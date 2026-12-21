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
 * - judgeReview: the Needs review box (Judges.reviewItems): "Use this match" credits the judge to whoever logged that
 *   ask and marks it Registered; "Keep as is" is remembered (Script Property REVIEW_KEEP_<judge id>) until the asks change. An admin's change to
 *   Unassigned is remembered apart (UNASSIGNED_KEEP_<judge id>) so the refresh doesn't credit them again.
 *
 * Browser-callable: judgesData, judgeSave, judgeRemove, judgesAssign, judgesRefresh, dailyRegisteredRefresh, judgeReview
 * (pinned by test/schema.test.js).
 */
var JudgesApi = (function () {
  'use strict';

  var CACHES = ['public-stats:v1', 'club-board:v1'];
  var REFRESHED_KEY = 'REGISTERED_REFRESH_AT'; // Script Property: when the refresh last ran, any way (ISO time; shown)
  var TRIGGER_KEY = 'REGISTERED_TRIGGER_AT'; // Script Property: when the trigger's run last ran (its 20-hour limit only)
  var MIN_GAP_MS = 20 * 60 * 60 * 1000; // a trigger call runs at most once in 20 hours
  // Script Properties per judge, kept apart so saving one never clears the other:
  var KEEP_PREFIX = 'REVIEW_KEEP_'; // the Needs review "Keep as is" key (Judges.reviewItems)
  var UNASSIGNED_PREFIX = 'UNASSIGNED_KEEP_'; // the asks an admin left a judge Unassigned for (Judges.autoKey)

  /** { judgeId: key } of every choice stored under prefix. */
  function keptChoices(prefix) {
    var all = PropertiesService.getScriptProperties().getProperties() || {}, out = Object.create(null);
    Object.keys(all).forEach(function (k) { if (k.indexOf(prefix) === 0) out[k.slice(prefix.length)] = all[k]; });
    return out;
  }
  function setKept(prefix, judgeId, key) {
    var props = PropertiesService.getScriptProperties();
    if (key) props.setProperty(prefix + judgeId, key); else props.deleteProperty(prefix + judgeId);
  }

  /**
   * After a referrer change only: set to Unassigned, remember the asks the refresh would credit them for, so it doesn't
   * undo that choice; set to someone, forget it. A save that keeps the referrer (a slots edit) changes nothing here.
   */
  function rememberUnassigned(judgeId, judge, referrerId, oldReferrerId) {
    if (referrerId === oldReferrerId) return;
    setKept(UNASSIGNED_PREFIX, judgeId, referrerId ? '' : Judges.autoKey(judge, Db.readTable('Invites'), Db.readTable('Roster')));
  }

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
      review: reviewView(rows, roster),
      today: todayFor(Db.config().values) // the form's default date registered
    };
  }

  /** Needs review items with what an admin needs to decide: each candidate ask, who logged it, and its contact details. */
  function reviewView(rows, roster) {
    var invites = Db.readTable('Invites');
    var items = Judges.reviewItems(rows, Db.readTable('Matches'), invites, roster, keptChoices(KEEP_PREFIX));
    var byId = Object.create(null), names = Object.create(null);
    invites.forEach(function (r) { var k = trimmed(r.id); if (k && !byId[k]) byId[k] = r; });
    roster.forEach(function (r) { if (trimmed(r.id)) names[trimmed(r.id)] = Judges.fullName(r); });
    return items.map(function (it) {
      return {
        judge_id: it.judge_id, kind: it.kind, key: it.key,
        asks: it.invite_ids.map(function (iid) {
          var r = byId[iid];
          return {
            invite_id: iid, first_name: trimmed(r.first_name), last_name: trimmed(r.last_name), email: trimmed(r.email), phone: trimmed(r.phone),
            credited_to_id: trimmed(r.credited_to_id), credited_to: names[trimmed(r.credited_to_id)] || ''
          };
        })
      };
    });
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

  /**
   * Sets who referred one judge: one manual Matches row, and the referrer's matching invite marked Registered. Returns
   * who was credited before ('' = unassigned).
   */
  function setReferrer(judgeId, judge, referrerId, me, now, roster) {
    var old = Db.readTable('Matches').filter(function (m) { return trimmed(m.registered_judge_id) === judgeId; })[0];
    var oldRef = old ? trimmed(old.credited_to_id) : '';
    var found = null;
    if (referrerId) {
      found = Judges.findInvite(judge, referrerId, Db.readTable('Invites'), roster);
      var registered = registeredStatus();
      if (found && registered && trimmed(found.status_id) !== trimmed(registered.id)) {
        Db.update('Invites', 'id', found.id, { status_id: registered.id, updated_at: now });
        Db.append('AuditLog', { at: now, actor_id: me, action: 'invite_registered', table: 'Invites', row_id: found.id, summary: 'Marked Registered from a registered judge' });
      }
    }
    // Same referrer and no exact match: keep the ask already linked (a close match an admin accepted in Needs review).
    var keepLink = !found && referrerId && referrerId === oldRef && old ? trimmed(old.invite_id) : '';
    var row = { invite_id: found ? trimmed(found.id) : keepLink, credited_to_id: referrerId, method: 'manual', decided_by_id: me, decided_at: now };
    // An edit that keeps the same referrer keeps when the credit was decided, so the big screen's "new in the last 7
    // days" arrows only count credit that actually changed (Owner, Dec 13 2026).
    if (old && referrerId && referrerId === oldRef && trimmed(old.decided_at)) {
      row.decided_at = trimmed(old.decided_at);
      row.decided_by_id = trimmed(old.decided_by_id);
      row.method = trimmed(old.method) || 'manual';
    }
    if (!Db.update('Matches', 'registered_judge_id', judgeId, row, { all: true })) {
      row.registered_judge_id = judgeId;
      Db.append('Matches', row);
    }
    return oldRef;
  }

  /**
   * Links judges to asks (Judges.refreshPlan) and writes the result. Call under the lock. only: optional
   * { judgeId: true }. actorId: the admin, or '' for the trigger and a member's new ask. Returns the counts and the
   * invite ids marked. One AuditLog row with counts only (no names). The writes go out together at the end (Db.batch,
   * speed review S5): a few grouped writes per tab, not one per ask or judge.
   */
  function applyRefresh(only, actorId, now) {
    return Db.batch(function () { return refreshWrites(only, actorId, now); });
  }

  function refreshWrites(only, actorId, now) {
    var roster = Db.readTable('Roster');
    var invites = Db.readTable('Invites');
    var plan = Judges.refreshPlan(Db.readTable('RegisteredJudges'), Db.readTable('Matches'), invites, roster, only, keptChoices(UNASSIGNED_PREFIX));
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
  function refreshAll(actorId, check, after) {
    var r = Db.withLock(function () {
      var no = check ? check() : null;
      if (no) return { refused: no };
      var now = new Date(authNow_()).toISOString();
      var done = applyRefresh(null, actorId, now);
      PropertiesService.getScriptProperties().setProperty(REFRESHED_KEY, now);
      if (after) after(now); // only once the refresh went through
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
      var last = Date.parse(PropertiesService.getScriptProperties().getProperty(TRIGGER_KEY) || '');
      return !isNaN(last) && authNow_() - last < MIN_GAP_MS ? { ok: true, skipped: true } : null;
    }, function (now) {
      PropertiesService.getScriptProperties().setProperty(TRIGGER_KEY, now); // a run that failed can be tried again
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
      var oldRef = setReferrer(id, v, checked.referred_by_id, meId, now, roster);
      // A new judge left unassigned is matched to the asks at once, as the daily refresh would.
      if (isEdit) rememberUnassigned(id, v, checked.referred_by_id, oldRef); // an edit to Unassigned stays Unassigned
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
      var olds = [];
      Db.batch(function () { // every judge's writes go out together (speed review S5)
        checked.forEach(function (c) {
          Db.update('RegisteredJudges', 'id', c.id, { referred_by_text: names[c.ref] || '', updated_at: now });
          olds.push(setReferrer(c.id, c.row, c.ref, meId, now, roster));
        });
        Db.append('AuditLog', {
          at: now, actor_id: meId, action: 'judges_assign', table: 'Matches', row_id: '',
          summary: 'Set referred by for ' + checked.length + (checked.length === 1 ? ' judge' : ' judges')
        });
      });
      // "Keep as is" choices change only once the sheet writes went through (review of PR 102), as in refreshAll.
      checked.forEach(function (c, i) { rememberUnassigned(c.id, c.row, c.ref, olds[i]); });
      return { ok: true };
    });
    return done.ok ? finish() : done;
  }

  /**
   * The Needs review box. change: { judge_id, key, action: 'use' | 'keep', invite_id }. The item must still be on the
   * list with the same key (else "This changed"). 'use': the ask must be one of the item's; the judge is credited to
   * whoever logged it (a manual Matches row, as if the admin picked them) and the ask is marked Registered.
   * 'keep': remembered until the matching asks change.
   */
  function judgeReview(token, change) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = trimmed(g.s.me.id);
    var c = change && typeof change === 'object' ? change : {};
    var jid = typeof c.judge_id === 'string' ? c.judge_id.trim() : '';
    var key = typeof c.key === 'string' ? c.key : '';
    var action = c.action === 'use' || c.action === 'keep' ? c.action : '';
    if (!jid || !key || !action) return refuse('That can\u2019t be saved. Please reload the list.');
    var done = Db.withLock(function () {
      var no = stillAdmin(meId);
      if (no) return no;
      var rows = Judges.activeRows(Db.readTable('RegisteredJudges'));
      var roster = Db.readTable('Roster');
      var item = Judges.reviewItems(rows, Db.readTable('Matches'), Db.readTable('Invites'), roster, keptChoices(KEEP_PREFIX))
        .filter(function (it) { return it.judge_id === jid && it.key === key; })[0];
      if (!item) return refuse('This changed since the list loaded. Please reload.');
      var now = new Date(authNow_()).toISOString();
      if (action === 'keep') {
        setKept(KEEP_PREFIX, jid, key);
        Db.append('AuditLog', { at: now, actor_id: meId, action: 'judge_review_keep', table: 'RegisteredJudges', row_id: jid, summary: 'Kept as is (' + item.kind + ')' });
        return { ok: true };
      }
      var iid = typeof c.invite_id === 'string' ? c.invite_id.trim() : '';
      if (item.invite_ids.indexOf(iid) < 0) return refuse('Pick one of the asks shown.');
      var inv = Db.readTable('Invites').filter(function (r) { return trimmed(r.id) === iid; })[0];
      var ref = Judges.checkReferrer(trimmed(inv && inv.credited_to_id), roster);
      if (!inv || !ref.ok || !ref.value) return refuse('Whoever logged that ask can\u2019t be credited. Pick another, or edit the judge.');
      var row = { invite_id: iid, credited_to_id: ref.value, method: 'manual', decided_by_id: meId, decided_at: now };
      if (!Db.update('Matches', 'registered_judge_id', jid, row, { all: true })) {
        row.registered_judge_id = jid;
        Db.append('Matches', row);
      }
      var names = Object.create(null);
      Judges.referrers(roster).forEach(function (p) { names[p.id] = p.name; });
      Db.update('RegisteredJudges', 'id', jid, { referred_by_text: names[ref.value] || '', updated_at: now });
      var registered = registeredStatus();
      if (registered && trimmed(inv.status_id) !== trimmed(registered.id)) Db.update('Invites', 'id', iid, { status_id: registered.id, updated_at: now });
      setKept(KEEP_PREFIX, jid, '');
      setKept(UNASSIGNED_PREFIX, jid, '');
      Db.append('AuditLog', { at: now, actor_id: meId, action: 'judge_review_use', table: 'Matches', row_id: jid, summary: 'Used the match from Needs review (' + item.kind + ')' });
      return { ok: true };
    });
    return done.ok ? finish() : done;
  }

  /**
   * The Matches rows that credit fromId with a judge through this ask, for judges still on the list (a removed judge's
   * row stays in Matches but no longer counts). Not browser-callable.
   */
  function linkedJudges(inviteId, fromId) {
    var iid = trimmed(inviteId), from = trimmed(fromId);
    if (!iid) return [];
    var live = Object.create(null);
    Judges.activeRows(Db.readTable('RegisteredJudges')).forEach(function (r) { live[trimmed(r.id)] = true; });
    return Db.readTable('Matches').filter(function (m) {
      var jid = trimmed(m.registered_judge_id);
      return jid && live[jid] && trimmed(m.invite_id) === iid && trimmed(m.credited_to_id) === from;
    });
  }

  /**
   * An ask moved to someone else (InvitesApi.updateInvite, Owner, Dec 20 2026): every judge credited to the ask's old
   * owner through that ask moves with it, as a manual credit by whoever moved it. Call under the lock. Not
   * browser-callable. Returns how many judges moved.
   */
  function moveCredit(inviteId, fromId, toId, me, now) {
    var to = trimmed(toId);
    if (!to) return 0;
    var moved = linkedJudges(inviteId, fromId);
    if (!moved.length) return 0;
    var names = Object.create(null);
    Judges.referrers(Db.readTable('Roster')).forEach(function (p) { names[p.id] = p.name; });
    moved.forEach(function (m) {
      var jid = trimmed(m.registered_judge_id);
      Db.update('Matches', 'registered_judge_id', jid, { credited_to_id: to, method: 'manual', decided_by_id: me, decided_at: now }, { all: true });
      Db.update('RegisteredJudges', 'id', jid, { referred_by_text: names[to] || '', updated_at: now });
    });
    return moved.length; // the caller clears CACHES once the sheet has the move (after SpreadsheetApp.flush)
  }

  return {
    judgeReview: judgeReview,
    judgesData: judgesData, judgeSave: judgeSave, judgeRemove: judgeRemove, judgesAssign: judgesAssign,
    judgesRefresh: judgesRefresh, scheduled: scheduled, applyRefresh: applyRefresh, moveCredit: moveCredit,
    linkedJudges: linkedJudges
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
function judgeReview(token, change) { return publicCall_(function () { return JudgesApi.judgeReview(token, change); }); }
