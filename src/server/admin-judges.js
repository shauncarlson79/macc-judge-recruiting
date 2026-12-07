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
 * Browser-callable: judgesData, judgeSave, judgeRemove, judgesAssign (pinned by test/schema.test.js).
 */
var JudgesApi = (function () {
  'use strict';

  var CACHES = ['public-stats:v1', 'club-board:v1'];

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
      today: todayFor(Db.config().values) // the form's default date registered
    };
  }

  function judgesData(token) {
    var g = gate(token);
    return g.error || data();
  }

  function todayFor(cfg) { return Goals.todayIn(cfg.timezone || Goals.DEFAULT_TZ, new Date(authNow_())); }

  /** Sets who referred one judge: one manual Matches row, and the referrer's matching invite marked Registered. */
  function setReferrer(judgeId, judge, referrerId, me, now, roster) {
    var found = null;
    if (referrerId) {
      found = Judges.findInvite(judge, referrerId, Db.readTable('Invites'), roster);
      var registered = Db.readTable('Statuses').filter(function (st) { return trimmed(st.stage) === 'registered' && Access.isActive(st); })
        .sort(function (a, b) { return (Number(a.sort) || 0) - (Number(b.sort) || 0); })[0];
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
      recordTotals();
      Db.append('AuditLog', {
        at: now, actor_id: meId, action: 'judge_save', table: 'RegisteredJudges', row_id: id,
        summary: (judge && judge.id ? 'Changed a registered judge' : 'Added a registered judge') + ' (' + v.slots + ' slots, ' + (checked.referred_by_id ? 'referred' : 'unassigned') + ')'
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

  return { judgesData: judgesData, judgeSave: judgeSave, judgeRemove: judgeRemove, judgesAssign: judgesAssign };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function judgesData(token) { return publicCall_(function () { return JudgesApi.judgesData(token); }); }
function judgeSave(token, judge) { return publicCall_(function () { return JudgesApi.judgeSave(token, judge); }); }
function judgeRemove(token, id) { return publicCall_(function () { return JudgesApi.judgeRemove(token, id); }); }
function judgesAssign(token, changes) { return publicCall_(function () { return JudgesApi.judgesAssign(token, changes); }); }
