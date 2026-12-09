/**
 * Registered judges: admins enter the judges who signed up on NCFCA, with who referred them (rules in
 * src/shared/judges.js). Every call checks the session and the admin role here on the server.
 *
 * - judgesData: the list (with emails and phones), judge types, and who can be credited. Admins only.
 * - judgeSave: add or change one judge and who referred them.
 * - judgeRemove: take a judge off the list (the row is made inactive, never deleted).
 * - judgesAssign: set "Referred by" for several judges at once (the big screen's Unassigned judges list).
 *
 * Every change, under the lock: keeps one "manual" Matches row per judge (blank credited_to_id = unassigned), marks
 * the referrer's matching invite Registered, writes today's Snapshots row from the list's totals (so the public page
 * and its chart follow the list), writes an AuditLog row with no names, emails, or phones, and clears the cached
 * public numbers and club board.
 *
 * - judgesRefresh: "Refresh now" on the list: runs the daily refresh (below) at once.
 * - dailyRegisteredRefresh: run each morning by a time-driven trigger the Owner adds in the Apps Script editor. Links
 *   registered judges to the asks students logged (Judges.refreshPlan): marks those asks Registered and credits an
 *   unassigned judge whose matching asks all come from one family. It never changes a "Referred by" an admin set and
 *   never un-marks an ask. Anyone's browser can call a top-level function, so it needs a trigger's event and runs at
 *   most once every 20 hours; it returns no data either way.
 *
 * Browser-callable: judgesData, judgeSave, judgeRemove, judgesAssign, judgesRefresh, dailyRegisteredRefresh
 * (pinned by test/schema.test.js).
 */
var JudgesApi = (function () {
  'use strict';

  var CACHES = ['public-stats:v1', 'club-board:v1'];
  var REFRESHED_KEY = 'REGISTERED_REFRESH_AT'; // Script Property: when the refresh last ran, any way (ISO time; shown)
  var TRIGGER_KEY = 'REGISTERED_TRIGGER_AT'; // Script Property: when the trigger's run last ran (its 20-hour limit only)
  var MIN_GAP_MS = 20 * 60 * 60 * 1000; // a trigger call runs at most once in 20 hours

  function refuse(message) { return { ok: false, message: message }; }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  function gate(token) {
    var s = Auth.session(token);
    if (!s) return { error: { ok: false, signedIn: false } };
    if (s.me.role !== 'admin') return { error: refuse('Only an admin can manage registered judges.') };
    return { s: s };
  }

  function data() {
    var rows = Db.readTable('RegisteredJudges');
    var roster = Db.readTable('Roster');
    var allTypes = Db.readTable('JudgeTypes');
    var types = allTypes.filter(function (t) { return t.id && Access.isActive(t); })
      .sort(function (a, b) { return (Number(a.sort) || 0) - (Number(b.sort) || 0); })
      .map(function (t) { return { id: trimmed(t.id), label: String(t.label) }; });
    return {
      ok: true,
      judges: Judges.list(rows, Db.readTable('Matches'), roster, allTypes),
      judge_types: types,
      people: Judges.referrers(roster).map(function (p) { return { id: p.id, name: p.name, role: p.role }; }),
      totals: Judges.totals(rows),
      refreshed_at: PropertiesService.getScriptProperties().getProperty(REFRESHED_KEY) || '',
      today: todayFor(Db.config().values) // the form's default date registered
    };
  }

  function judgesData(token) {
    var g = gate(token);
    return g.error || data();
  }

  function todayFor(cfg) { return Goals.todayIn(cfg.timezone || Goals.DEFAULT_TZ, new Date(authNow_())); }

  /** The Registered status row (first active one by sort), or undefined. */
  function registeredStatus() {
    return Db.readTable('Statuses').filter(function (st) { return trimmed(st.stage).toLowerCase() === 'registered' && Access.isActive(st); })
      .sort(function (a, b) { return (Number(a.sort) || 0) - (Number(b.sort) || 0); })[0];
  }

  /** Sets who referred one judge: one manual Matches row, and the referrer's matching invite marked Registered. */
  function setReferrer(judgeId, judge, referrerId, me, now, roster) {
    var found = null;
    if (referrerId) {
      found = Judges.findInvite(judge, referrerId, Db.readTable('Invites'), roster);
      var registered = registeredStatus();
      if (found && registered && trimmed(found.status_id) !== trimmed(registered.id)) {
        Db.update('Invites', 'id', found.id, { status_id: registered.id, updated_at: now });
        Db.append('AuditLog', { at: now, actor_id: me, action: 'invite_registered', table: 'Invites', row_id: found.id, summary: 'Marked Registered from a registered judge' });
      }
    }
    var row = { invite_id: found ? trimmed(found.id) : '', credited_to_id: referrerId, method: 'manual', decided_by_id: me, decided_at: now };
    if (!Db.update('Matches', 'registered_judge_id', judgeId, row, { all: true })) {
      row.registered_judge_id = judgeId;
      Db.append('Matches', row);
    }
  }

  /**
   * Links judges to asks (Judges.refreshPlan) and writes the result. Call under the lock. only: optional
   * { judgeId: true }. actorId: the admin, or '' for the trigger and a member's new ask. Returns the counts and the
   * invite ids marked. One AuditLog row with counts only (no names).
   */
  function applyRefresh(only, actorId, now) {
    var roster = Db.readTable('Roster');
    var invites = Db.readTable('Invites');
    var plan = Judges.refreshPlan(Db.readTable('RegisteredJudges'), Db.readTable('Matches'), invites, roster, only);
    var registered = registeredStatus();
    var marked = [];
    if (registered) {
      var byId = Object.create(null);
      invites.forEach(function (r) { var k = trimmed(r.id); if (k && !byId[k]) byId[k] = r; });
      plan.marks.forEach(function (iid) {
        var row = byId[iid];
        if (!row || trimmed(row.status_id) === trimmed(registered.id)) return;
        if (Db.update('Invites', 'id', iid, { status_id: registered.id, updated_at: now })) marked.push(iid);
      });
    }
    var names = Object.create(null);
    Judges.referrers(roster).forEach(function (p) { names[p.id] = p.name; });
    var credited = 0;
    plan.links.forEach(function (l) {
      if (!l.auto) { Db.update('Matches', 'registered_judge_id', l.judge_id, { invite_id: l.invite_id }, { all: true }); return; }
      var row = { invite_id: l.invite_id, credited_to_id: l.credited_to_id, method: 'auto', decided_by_id: actorId || '', decided_at: now };
      if (!Db.update('Matches', 'registered_judge_id', l.judge_id, row, { all: true })) {
        row.registered_judge_id = l.judge_id;
        Db.append('Matches', row);
      }
      Db.update('RegisteredJudges', 'id', l.judge_id, { referred_by_text: names[l.credited_to_id] || '', updated_at: now });
      credited++;
    });
    var linked = plan.links.length;
    if (marked.length || linked) {
      Db.append('AuditLog', {
        at: now, actor_id: actorId || 'refresh', action: 'judges_refresh', table: 'Matches', row_id: '',
        summary: 'Registered refresh: ' + marked.length + ' asks marked Registered, ' + linked + ' judges linked, ' + credited + ' credited automatically'
      });
    }
    return { marked: marked, linked: linked, credited: credited, changed: marked.length + linked > 0 };
  }

  /**
   * The whole-list refresh. Everything happens under the lock: check(), when given, runs first and may refuse
   * (returning a result that is passed back as is); then the refresh, and when it ran.
   */
  function refreshAll(actorId, check) {
    var r = Db.withLock(function () {
      var no = check ? check() : null;
      if (no) return { refused: no };
      var now = new Date(authNow_()).toISOString();
      var done = applyRefresh(null, actorId, now);
      PropertiesService.getScriptProperties().setProperty(REFRESHED_KEY, now);
      return done;
    });
    if (r.changed) CACHES.forEach(function (k) { CacheService.getScriptCache().remove(k); });
    return r;
  }

  /** "Refresh now" (admins). Doesn't touch the trigger's 20-hour limit, so the next morning's run still happens. */
  function judgesRefresh(token) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = trimmed(g.s.me.id);
    var r = refreshAll(meId, function () { return stillAdmin(meId); }); // checked again under the lock
    if (r.refused) return r.refused;
    var out = data();
    out.refresh = { marked: r.marked.length, linked: r.linked, credited: r.credited };
    return out;
  }

  /**
   * The time-driven trigger. Needs a trigger's event object; skips if the trigger's run happened in the last 20 hours.
   * The limit is checked and recorded under the lock, so calls at the same moment can't all get through. No data back.
   */
  function scheduled(e) {
    if (!e || typeof e !== 'object' || typeof e.triggerUid !== 'string' || !e.triggerUid) return { ok: false };
    var r = refreshAll('', function () {
      var props = PropertiesService.getScriptProperties();
      var last = Date.parse(props.getProperty(TRIGGER_KEY) || '');
      if (!isNaN(last) && authNow_() - last < MIN_GAP_MS) return { ok: true, skipped: true };
      props.setProperty(TRIGGER_KEY, new Date(authNow_()).toISOString());
      return null;
    });
    return r.refused || { ok: true };
  }

  /** Today's Snapshots row from the list, so the public page and its chart show the list's totals. */
  function recordTotals() {
    var cfg = Db.config().values;
    var t = Judges.totals(Db.readTable('RegisteredJudges'));
    var date = todayFor(cfg);
    var row = { slots_filled: String(t.slots), judges: String(t.judges), source: 'judges' };
    if (!Db.update('Snapshots', 'date', date, row, { all: true })) {
      Db.append('Snapshots', { date: date, slots_filled: row.slots_filled, judges: row.judges, asks: '', source: 'judges' });
    }
  }

  function finish() {
    CACHES.forEach(function (k) { CacheService.getScriptCache().remove(k); });
    return data();
  }

  /** The admin row under the lock: refuses an admin made inactive or demoted while the call waited. */
  function stillAdmin(meId) {
    var meRow = Db.readTable('Roster').filter(function (r) { return trimmed(r.id) === meId; })[0];
    if (!meRow || !Access.isValidMember(meRow)) return { ok: false, signedIn: false };
    if (meRow.role !== 'admin') return refuse('Only an admin can manage registered judges.');
    return null;
  }

  function judgeSave(token, judge) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = trimmed(g.s.me.id);
    var done = Db.withLock(function () {
      var no = stillAdmin(meId);
      if (no) return no;
      var rows = Db.readTable('RegisteredJudges');
      var roster = Db.readTable('Roster');
      var cfg = Db.config().values;
      var checked = Judges.validate(judge, {
        rows: rows, judgeTypes: Db.readTable('JudgeTypes'), roster: roster, matches: Db.readTable('Matches'),
        today: todayFor(cfg), recruitingStart: cfg.recruiting_start // date registered: recruiting start to today
      });
      if (!checked.ok) return checked;
      var v = checked.value;
      var now = new Date(authNow_()).toISOString();
      var id = judge && typeof judge.id === 'string' ? judge.id.trim() : '';
      var isEdit = !!id; // a blank or spaces-only id is a new judge
      v.updated_at = now;
      if (id) {
        if (!Db.update('RegisteredJudges', 'id', id, v)) return refuse('That judge wasn’t found. Please reload the list.');
      } else {
        id = 'rj-' + Utilities.getUuid();
        v.id = id;
        v.import_id = '';
        v.active = 'TRUE';
        v.entered_by_id = meId;
        Db.append('RegisteredJudges', v);
      }
      var who = roster.filter(function (p) { return trimmed(p.id) === checked.referred_by_id; })[0]; // may be inactive (kept on an edit)
      Db.update('RegisteredJudges', 'id', id, { referred_by_text: who ? Judges.fullName(who) : '' });
      setReferrer(id, v, checked.referred_by_id, meId, now, roster);
      // A new judge left unassigned is matched to the asks at once, as the daily refresh would.
      if (!isEdit && !checked.referred_by_id) { var only = {}; only[id] = true; applyRefresh(only, meId, now); }
      recordTotals();
      Db.append('AuditLog', {
        at: now, actor_id: meId, action: 'judge_save', table: 'RegisteredJudges', row_id: id,
        summary: (isEdit ? 'Changed a registered judge' : 'Added a registered judge') + ' (' + v.slots + ' slots, ' + (checked.referred_by_id ? 'referred' : 'unassigned') + ')'
      });
      return { ok: true, id: id };
    });
    if (!done.ok) return done;
    var out = finish();
    out.saved = done.id;
    return out;
  }

  function judgeRemove(token, id) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = trimmed(g.s.me.id);
    var want = typeof id === 'string' ? id.trim() : '';
    var done = Db.withLock(function () {
      var no = stillAdmin(meId);
      if (no) return no;
      var live = Judges.activeRows(Db.readTable('RegisteredJudges')).some(function (r) { return trimmed(r.id) === want; });
      if (!want || !live) return refuse('That judge wasn’t found. Please reload the list.');
      var now = new Date(authNow_()).toISOString();
      Db.update('RegisteredJudges', 'id', want, { active: 'FALSE', updated_at: now });
      recordTotals();
      Db.append('AuditLog', { at: now, actor_id: meId, action: 'judge_remove', table: 'RegisteredJudges', row_id: want, summary: 'Removed a registered judge' });
      return { ok: true };
    });
    return done.ok ? finish() : done;
  }

  /** changes: [{ id, referred_by_id }]. All are checked first; nothing is written if any is refused. */
  function judgesAssign(token, changes) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = trimmed(g.s.me.id);
    var list = Array.isArray(changes) ? changes.slice(0, 500) : [];
    if (!list.length) return refuse('Nothing to save.');
    var done = Db.withLock(function () {
      var no = stillAdmin(meId);
      if (no) return no;
      var rows = Judges.activeRows(Db.readTable('RegisteredJudges'));
      var roster = Db.readTable('Roster');
      var byId = Object.create(null);
      rows.forEach(function (r) { byId[trimmed(r.id)] = r; });
      var checked = [];
      for (var i = 0; i < list.length; i++) {
        var c = list[i] && typeof list[i] === 'object' ? list[i] : {};
        var id = typeof c.id === 'string' ? c.id.trim() : '';
        if (!byId[id]) return refuse('A judge on this list wasn’t found. Please reload.');
        var ref = Judges.checkReferrer(c.referred_by_id, roster);
        if (!ref.ok) return ref;
        checked.push({ id: id, row: byId[id], ref: ref.value });
      }
      var now = new Date(authNow_()).toISOString();
      var names = Object.create(null);
      Judges.referrers(roster).forEach(function (p) { names[p.id] = p.name; });
      checked.forEach(function (c) {
        Db.update('RegisteredJudges', 'id', c.id, { referred_by_text: names[c.ref] || '', updated_at: now });
        setReferrer(c.id, c.row, c.ref, meId, now, roster);
      });
      Db.append('AuditLog', {
        at: now, actor_id: meId, action: 'judges_assign', table: 'Matches', row_id: '',
        summary: 'Set referred by for ' + checked.length + (checked.length === 1 ? ' judge' : ' judges')
      });
      return { ok: true };
    });
    return done.ok ? finish() : done;
  }

  return {
    judgesData: judgesData, judgeSave: judgeSave, judgeRemove: judgeRemove, judgesAssign: judgesAssign,
    judgesRefresh: judgesRefresh, scheduled: scheduled, applyRefresh: applyRefresh
  };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function judgesData(token) { return publicCall_(function () { return JudgesApi.judgesData(token); }); }
function judgeSave(token, judge) { return publicCall_(function () { return JudgesApi.judgeSave(token, judge); }); }
function judgeRemove(token, id) { return publicCall_(function () { return JudgesApi.judgeRemove(token, id); }); }
function judgesAssign(token, changes) { return publicCall_(function () { return JudgesApi.judgesAssign(token, changes); }); }
function judgesRefresh(token) { return publicCall_(function () { return JudgesApi.judgesRefresh(token); }); }
// Run by the daily time-driven trigger (Apps Script editor > Triggers). Not for browsers: see JudgesApi.scheduled.
function dailyRegisteredRefresh(e) { return publicCall_(function () { return JudgesApi.scheduled(e); }); }
