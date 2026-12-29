/**
 * Recruiter hub and invites. Every call checks the session and that the signed-in person may act for the student
 * (src/shared/access.js): an admin for any student, a parent for their family's students, a student for themselves.
 *
 * - hubData: lookups for the wizard, the student's goals, their invites and next step, and the club total.
 * - logInvite: one new invite (one ask) plus its first contact. A person the club already invited gets a warning
 *   (with only the date, never who) unless the recruiter confirms. Someone already on the Registered judges list is
 *   linked at once (JudgesApi.applyRefresh) and the ask saved as Registered.
 * - updateInvite: change where an invite stands, edit its Note, and/or add a follow-up contact (follow-ups never add asks).
 *   Registered is the club's to set (an admin now; Phase 3 matching later): members can't pick it, and once an
 *   invite is Registered they can add follow-ups but not change where it stands.
 *
 * Instant saves (Dec 20 2026): the page moves on before the answer comes back and may send the same save again after a
 * dropped connection. Each save may carry a one-time request id (8-64 letters, digits, or dashes); a repeat of one
 * this person's save already used answers as that save did, without writing again. Ids are kept in the script cache
 * for 6 hours. A new ask's id is kept once its rows are written, before the lock is let go, and dropped again if the
 * save then fails, so a lost save is never reported as saved; if a repeat slips past the cache, the duplicate-person
 * warning still stops it.
 *
 * Saved hubs (speed review 3, Dec 29 2026): each built hub is kept in the script cache for 5 minutes, gzipped, per signed-in
 * person and person recruited as, stamped with Db.dataVersion() and the day. Any save to a tab the hub is built from
 * changes the version, so the next call builds it again; a hand edit in the sheet shows within 5 minutes. A saved hub is
 * only handed out after the same sign-in and "may act for" checks as a fresh one.
 *
 * Contact details go only to people allowed to act for that student and are never written to the AuditLog.
 * Browser-callable: hubData, logInvite, updateInvite (pinned by test/schema.test.js).
 */
var InvitesApi = (function () {
  'use strict';

  function refuse(message) { return { ok: false, message: message }; }

  var REQUEST_PREFIX = 'req:v1:';
  var REQUEST_SECONDS = 6 * 60 * 60;

  /** The cache key for this person's request id: '' when none was sent, null when it isn't a valid id. */
  function requestKey(me, requestId) {
    if (requestId === undefined || requestId === null || requestId === '') return '';
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(requestId)) return null;
    return REQUEST_PREFIX + Auth.sha256Hex(String(me.id) + ':' + requestId); // never matches another person's id
  }
  function requestDone(key) {
    if (!key) return null;
    try { var hit = CacheService.getScriptCache().get(key); return hit ? JSON.parse(hit) : null; } catch (e) { return null; }
  }
  function rememberRequest(key, answer) {
    if (key) { try { CacheService.getScriptCache().put(key, JSON.stringify(answer), REQUEST_SECONDS); } catch (e) { /* best effort */ } }
  }
  function forgetRequest(key) {
    if (key) { try { CacheService.getScriptCache().remove(key); } catch (e) { /* best effort */ } }
  }

  function isAdmin(me) { return !!me && me.role === 'admin'; }
  // Hand-edited cells can carry stray spaces or capitals, so match loosely: the Registered checks must fail closed.
  function cleanStage(stage) { return String(stage || '').trim().toLowerCase(); }
  function stageOf(statuses, id) {
    var key = String(id || '').trim();
    var row = statuses.filter(function (r) { return String(r.id || '').trim() === key; })[0];
    return row ? cleanStage(row.stage) : '';
  }

  function active(rows) {
    return rows.filter(function (r) { return Access.isActive(r); })
      .sort(function (a, b) { return Number(a.sort) - Number(b.sort); })
      .map(function (r) {
        var o = { id: r.id, label: r.label };
        if (r.stage) o.stage = cleanStage(r.stage); // so the screen hides the Registered chip the same way
        if (r.counts_toward_goal !== undefined) o.counts_toward_goal = String(r.counts_toward_goal).trim().toUpperCase() !== 'FALSE';
        return o;
      });
  }

  function lookups() {
    return {
      judgeTypes: Db.readTable('JudgeTypes'),
      relationships: Db.readTable('Relationships'),
      methods: Db.readTable('ContactMethods'),
      statuses: Db.readTable('Statuses')
    };
  }

  function todayFor(cfg) {
    return Goals.todayIn(cfg.timezone || Goals.DEFAULT_TZ, new Date(authNow_()));
  }

  /** Signed-in person who may act for actorId, or a refusal. */
  function gate(token, actorId) {
    var s = Auth.session(token);
    if (!s) return { error: { ok: false, signedIn: false } };
    if (typeof actorId !== 'string' || !Access.canActFor(s.me, s.roster, actorId)) {
      return { error: refuse('You can’t log invites for that person.') };
    }
    return { s: s };
  }

  function activeStudents(roster) {
    return roster.filter(function (r) { return Access.isValidMember(r) && String(r.is_student).toUpperCase() === 'TRUE'; });
  }

  /** Goals for every active student, plus the average slots per judge they used (Admin settings shows these). */
  function studentGoals(cfg, roster) {
    var students = activeStudents(roster);
    var families = {};
    students.forEach(function (r) { if (r.family_id) families[r.family_id] = true; });
    var avg = cfg.avg_slots_per_judge ||
      Goals.recommendSlotsPerJudge({ slotTarget: cfg.slot_target, families: Object.keys(families).length }).recommended;
    var goals = Goals.computeGoals({
      slotTarget: cfg.slot_target, avgSlotsPerJudge: avg, activeStudents: students.length,
      askMultiplier: cfg.ask_multiplier, judgesPerStudentOverride: cfg.judges_per_student_override,
      asksPerStudentOverride: cfg.asks_per_student_override
    });
    goals.avgSlotsPerJudge = avg;
    return goals;
  }

  /**
   * Each active student in this parent's family with asks, said yes, and the registered judges and slots credited to
   * them (src/shared/judges.js creditFor). The parent is the one being
   * recruited as: the signed-in parent, or a parent an admin is seeing the app as (gate() already checked canActFor).
   */
  function tid(v) { return String(v == null ? '' : v).trim(); } // hand-edited cells may carry spaces

  /** The active students in this parent's family (never the parent), with trimmed ids. */
  function familyStudents(roster, parentId) {
    var pid = tid(parentId);
    var parent = roster.filter(function (r) { return Access.isValidMember(r) && tid(r.id) === pid; })[0];
    var fam = parent ? tid(parent.family_id) : '';
    if (!fam) return [];
    return activeStudents(roster)
      .filter(function (r) { return r.role === 'student' && tid(r.family_id) === fam && tid(r.id) !== pid; })
      .map(function (r) { return { id: tid(r.id), first_name: r.first_name, last_initial: r.last_initial, last_name: tid(r.last_name) }; });
  }

  function familyStats(s, parentId, lk, goals, cfg, reg) {
    var students = familyStudents(s.roster, parentId);
    if (!students.length) return [];
    var invites = Db.readTable('Invites');
    var today = todayFor(cfg);
    return students.map(function (st) {
      var theirs = invites.filter(function (r) { return tid(r.credited_to_id) === st.id; });
      var c = Invites.hub(theirs, [], lk.statuses, goals, today, lk.judgeTypes, cfg.timezone).counts;
      var got = Judges.creditFor(reg.rows, reg.matches, st.id);
      return {
        id: st.id, first_name: st.first_name, last_initial: st.last_initial, last_name: st.last_name, asks: c.asks, said_yes: c.said_yes,
        judges: got.judges, slots: got.slots, no_slots: got.no_slots
      };
    });
  }

  /**
   * Every ask credited to a student in this parent's family, for the lists in the parent's "Me" view (Owner, Dec 20
   * 2026): one entry per student, shaped like a hub (actor, people, counts). The parent's own tiles and next step never
   * count them. Their credit notes and slot counts join the hub's, which are keyed by invite id.
   */
  function familyAsks(s, parentId, lk, goals, cfg, reg, out) {
    var students = familyStudents(s.roster, parentId);
    if (!students.length) return [];
    var invites = Db.readTable('Invites');
    var contacts = Db.readTable('Contacts');
    var today = todayFor(cfg);
    var add = function (into, from) { Object.keys(from || {}).forEach(function (k) { into[k] = from[k]; }); };
    return students.map(function (st) {
      var theirs = invites.filter(function (r) { return tid(r.credited_to_id) === st.id; });
      var ids = {};
      theirs.forEach(function (r) { ids[r.id] = true; });
      var h = Invites.hub(theirs, contacts.filter(function (c) { return ids[c.invite_id]; }), lk.statuses, goals, today, lk.judgeTypes, cfg.timezone);
      add(out.credit_notes, Judges.creditNotes(theirs, reg.rows, reg.matches, s.roster, st.id, lk.statuses));
      add(out.slot_counts, Judges.slotCounts(theirs, reg.rows, lk.statuses, reg.matches));
      return {
        actor: { id: st.id, first_name: st.first_name, last_initial: st.last_initial, last_name: st.last_name, role: 'student' },
        hub: { people: h.people, counts: h.counts }
      };
    });
  }

  function build(s, actorId) {
    var cfg = Db.config().values;
    var lk = lookups();
    var mine = Db.readTable('Invites').filter(function (r) { return r.credited_to_id === actorId; });
    var ids = {};
    mine.forEach(function (r) { ids[r.id] = true; });
    var contacts = Db.readTable('Contacts').filter(function (c) { return ids[c.invite_id]; });
    var actor = Access.actorsFor(s.me, s.roster).filter(function (a) { return a.id === actorId; })[0];
    var club = StatsApi.publicStats();
    var goals = studentGoals(cfg, s.roster);
    // Registered judges an admin entered, and who each one is credited to: the "slots you brought in" tile.
    var reg = { rows: Db.readTable('RegisteredJudges'), matches: Db.readTable('Matches') };
    var out = {
      ok: true,
      actor: actor,
      can_confirm: isAdmin(s.me), // may set Registered; the server checks again on save
      today: todayFor(cfg),
      recruiting_start: cfg.recruiting_start,
      lookups: { judgeTypes: active(lk.judgeTypes), relationships: active(lk.relationships), methods: active(lk.methods), statuses: active(lk.statuses) },
      retired_labels: Settings.retiredLabels([lk.judgeTypes, lk.relationships, lk.methods, lk.statuses]), // for old invites
      hub: Invites.hub(mine, contacts, lk.statuses, goals, todayFor(cfg), lk.judgeTypes, cfg.timezone),
      // Asks that match a registered judge credited to another family ('other') or to no one yet ('undecided').
      credit_notes: Judges.creditNotes(mine, reg.rows, reg.matches, s.roster, actorId, lk.statuses),
      // Slots each Registered ask's judge signed up for (0 shows red); none until the judge is on the list.
      slot_counts: Judges.slotCounts(mine, reg.rows, lk.statuses, reg.matches),
      // Registered judges and slots credited to this recruiter (asks are the personal target; slots add to the club's).
      credit: Judges.creditFor(reg.rows, reg.matches, actorId),
      // Club row on the hub: all counted asks (the cached club board), and the slots filled and judges from the
      // Registered judges list (public totals), against the club target in slots.
      club: {
        slots: club.slots, need: club.need, target: club.target, slot_goal: club.target,
        asks: BoardApi.totalAsks(s.roster), ask_goal: goals.asksPerStudent * activeStudents(s.roster).length,
        judges: club.judges == null ? null : club.judges
      }
    };
    // A parent recruiting as themselves (or an admin seeing the app as that parent) also sees each of their family's
    // students against the same goals.
    // An admin may move an ask to any active student or parent: the list for the person page, grouped by family.
    if (isAdmin(s.me)) {
      var famNames = {};
      Db.readTable('Families').forEach(function (f) { famNames[tid(f.id)] = String(f.name || '').trim(); });
      out.credit_choices = Judges.referrers(s.roster).map(function (p) {
        return { id: p.id, name: p.name, role: p.role, family: famNames[p.family_id] || '' };
      });
    }
    // Their asks show in the lists too, each with whose it is, so the parent can follow up without switching.
    if (actor && actor.role === 'parent') {
      out.family = familyStats(s, actorId, lk, goals, cfg, reg);
      out.family_asks = familyAsks(s, actorId, lk, goals, cfg, reg, out);
    }
    return out;
  }

  var HUB_PREFIX = 'hub:v1:';
  var HUB_SECONDS = 300;
  var GZ = 'gz:';

  /**
   * The hub, from the saved copy when nothing it is built from has changed since, else built and saved. The version is
   * the one from before this request's first read (Db.readVersion), so a copy built from rows a save then replaced
   * carries the old version and is never used, also when the save came between this request's reads (review of PR 114).
   */
  function cachedBuild(s, actorId) {
    var c = CacheService.getScriptCache(), key = '', version = '', today = '';
    try {
      version = Db.readVersion(); // from before this request read anything, the session's roster included
      if (!version) throw new Error('no version');
      today = todayFor(Db.config().values);
      key = HUB_PREFIX + Auth.sha256Hex(String(s.me.id) + ':' + actorId);
      var hit = c.get(key);
      if (hit && hit.indexOf(GZ) === 0) {
        var saved = JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(hit.slice(GZ.length)), 'application/x-gzip'))
          .getDataAsString('UTF-8'));
        if (saved && saved.version === version && saved.day === today && saved.hub && saved.hub.ok) return saved.hub;
      }
    } catch (e) { key = ''; /* build it as before */ }
    var hub = build(s, actorId);
    if (key && hub && hub.ok && hub.today === today) {
      try {
        var json = JSON.stringify({ version: version, day: today, hub: hub });
        c.put(key, GZ + Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(json, 'application/json')).getBytes()), HUB_SECONDS);
      } catch (e) { /* too big to save, or the cache refused it: fine */ }
    }
    return hub;
  }

  function hubData(token, actorId) {
    var g = gate(token, actorId);
    return g.error || cachedBuild(g.s, actorId);
  }

  /** The hub for a session already checked (whoAmI, verifyCode), or null when this person may not act for actorId. */
  function hubFor(s, actorId) {
    if (typeof actorId !== 'string' || !Access.canActFor(s.me, s.roster, actorId)) return null;
    return cachedBuild(s, actorId);
  }

  function logInvite(token, actorId, entry, confirmDuplicate, requestId) {
    var g = gate(token, actorId);
    if (g.error) return g.error;
    var rk = requestKey(g.s.me, requestId);
    if (rk === null) return refuse('That didn\u2019t save. Please try again.');
    var cfg = Db.config().values;
    var checked = Invites.validateNew(entry, lookups(), todayFor(cfg), cfg.recruiting_start);
    if (!checked.ok) return checked;
    var v = checked.value;
    var remembered = false;
    var saved;
    try {
      saved = Db.withLock(function () {
        var again = requestDone(rk); // this save already went through (a repeat after a dropped connection)
        if (again && again.id) return { ok: true, id: again.id, registered: again.registered === true };
        var dup = Invites.findDuplicate(v, Db.readTable('Invites'), cfg.timezone);
        if (dup && confirmDuplicate !== true) return { ok: false, duplicate: { date: dup.date } };
        var now = new Date(authNow_()).toISOString();
        var id = 'inv-' + Utilities.getUuid();
        Db.append('Invites', {
          id: id, first_name: v.first_name, last_name: v.last_name, email: v.email, phone: v.phone,
          judge_type_id: v.judge_type_id, relationship_id: v.relationship_id, status_id: v.status_id,
          credited_to_id: actorId, entered_by_id: g.s.me.id, finals_candidate: '', notes: v.notes, created_at: now, updated_at: now
        });
        Db.append('Contacts', {
          id: 'ct-' + Utilities.getUuid(), invite_id: id, method_id: v.method_id, contact_date: v.contact_date,
          outcome: '', follow_up_date: '', entered_by_id: g.s.me.id, created_at: now
        });
        Db.append('AuditLog', {
          at: now, actor_id: g.s.me.id, action: 'invite_log', table: 'Invites', row_id: id,
          summary: 'Invite logged for ' + actorId + (dup ? ' (confirmed after duplicate warning)' : '')
        });
        // Already on the Registered judges list? Mark and link them now, as the daily refresh would (never changes who a
        // judge is credited to). The recruiter hears whether this ask was marked Registered, and the hub's credit_notes
        // say "another family" or "not decided yet", never who.
        var hits = Judges.judgesFor(v, Db.readTable('RegisteredJudges'));
        var registered = false;
        if (hits.length) {
          var only = {};
          hits.forEach(function (h) { only[h] = true; });
          registered = JudgesApi.applyRefresh(only, '', now).marked.indexOf(id) >= 0;
        }
        // Saved to the sheet first, then kept before the lock is let go, so a repeat waiting on the lock finds it and a
        // failed save is never kept (review of PR 100).
        SpreadsheetApp.flush();
        rememberRequest(rk, { id: id, registered: registered });
        remembered = true;
        return { ok: true, id: id, registered: registered };
      });
    } catch (e) {
      if (remembered) forgetRequest(rk); // the save didn't go through after all (the flush failed): not done
      throw e;
    }
    if (!saved.ok) return saved;
    if (saved.registered) ['public-stats:v1', 'club-board:v1'].forEach(function (k) { CacheService.getScriptCache().remove(k); });
    var out = cachedBuild(g.s, actorId);
    out.saved = saved.id;
    out.already_registered = saved.registered;
    return out;
  }

  function updateInvite(token, actorId, inviteId, change, requestId) {
    var g = gate(token, actorId);
    if (g.error) return g.error;
    var rk = requestKey(g.s.me, requestId);
    if (rk === null) return refuse('That didn\u2019t save. Please try again.');
    if (typeof inviteId !== 'string' || !inviteId.trim()) return refuse('That invite wasn\u2019t found.');
    var wanted = inviteId.trim();
    var c = change && typeof change === 'object' ? change : {};
    var cfg = Db.config().values;
    var lk = lookups();
    var status = null, follow = null;
    if (c.status_id !== undefined) {
      status = lk.statuses.filter(function (r) { return r.id === c.status_id && Access.isActive(r); })[0];
      if (!status) return refuse('Pick where things stand.');
      if (cleanStage(status.stage) === 'registered' && !isAdmin(g.s.me)) {
        return refuse('Only the club can mark someone Registered, once they\u2019ve signed up.');
      }
    }
    var notes = null;
    if (c.notes !== undefined) {
      notes = Invites.validateNotes(c.notes);
      if (!notes.ok) return notes;
    }
    if (c.follow_up) {
      follow = Invites.validateFollowUp(c.follow_up, lk.methods, todayFor(cfg), cfg.recruiting_start);
      if (!follow.ok) return follow;
    }
    // Moving the ask to someone else (Owner, Dec 20 2026): an active student or parent this person may act for, so a
    // parent within their family and an admin to anyone. Never an admin, and never anyone a student picks but themselves.
    var credit = null;
    if (c.credit_to !== undefined) {
      var want = typeof c.credit_to === 'string' ? c.credit_to.trim() : '';
      credit = Judges.referrers(g.s.roster).filter(function (p) { return p.id === want; })[0] || null;
      if (!credit || !Access.canActFor(g.s.me, g.s.roster, want)) return refuse('Pick someone from the list to move this ask to.');
    }
    if (!status && !follow && !notes && !credit) return refuse('Nothing to save.');
    var remembered = false;
    var done;
    try {
      done = Db.withLock(function () {
        // A repeat of a save that went through (a follow-up must not be added twice). Kept under the lock, so a repeat
        // that waited for this lock sees it.
        if (requestDone(rk)) return { ok: true };
        // The first row whose trimmed id matches is the one Db.update changes, so check that same row.
        var row = Db.readTable('Invites').filter(function (r) { return String(r.id).trim() === wanted; })[0];
        // Only an invite credited to this student; anything else looks the same as a missing one.
        if (!row || row.credited_to_id !== actorId) return refuse('That invite wasn\u2019t found.');
        if (status && status.id !== String(row.status_id || '').trim() && stageOf(lk.statuses, row.status_id) === 'registered' && !isAdmin(g.s.me)) {
          return refuse('The club confirmed this person registered, so only the club can change where things stand.');
        }
        var from = tid(row.credited_to_id);
        var moving = credit && credit.id !== from ? credit : null;
        // A move goes by the roster as it is now, read under the lock: the mover may have lost admin, or the person
        // picked may have left, since this session was read (the judges screens check the same way).
        var admin = isAdmin(g.s.me);
        if (moving) {
          var roster = Db.readTable('Roster');
          var meNow = roster.filter(function (r) { return tid(r.id) === tid(g.s.me.id); })[0];
          if (!meNow || !Access.isValidMember(meNow)) return { ok: false, signedIn: false };
          var still = Judges.referrers(roster).some(function (p) { return p.id === moving.id; });
          if (!still || !Access.canActFor(meNow, roster, moving.id)) return refuse('Pick someone from the list to move this ask to.');
          admin = isAdmin(meNow);
        }
        // Once the club links an ask to a registered judge, only the club moves it (the judge's slots move with it).
        // Linked means Registered, or a judge on the list still credited through this ask (say the status was changed back).
        if (moving && !admin && (stageOf(lk.statuses, row.status_id) === 'registered' || JudgesApi.linkedJudges(row.id, from).length)) {
          return refuse('The club linked this person to a registered judge, so only the club can change who gets credit.');
        }
        if (!status && !follow && !notes && !moving) return { ok: true }; // already credited to that person
        var now = new Date(authNow_()).toISOString();
        var patch = { updated_at: now };
        if (status) patch.status_id = status.id;
        if (notes) patch.notes = notes.value;
        if (moving) patch.credited_to_id = moving.id;
        if (!Db.update('Invites', 'id', wanted, patch)) return refuse('That invite wasn\u2019t found.');
        var judgesMoved = moving && admin ? JudgesApi.moveCredit(row.id, from, moving.id, g.s.me.id, now) : 0;
        if (follow) {
          Db.append('Contacts', {
            id: 'ct-' + Utilities.getUuid(), invite_id: row.id, method_id: follow.value.method_id,
            contact_date: follow.value.contact_date, outcome: follow.value.outcome, follow_up_date: '',
            entered_by_id: g.s.me.id, created_at: now
          });
        }
        Db.append('AuditLog', {
          at: now, actor_id: g.s.me.id, action: 'invite_update', table: 'Invites', row_id: row.id,
          // Names the change only, never the note's words.
          summary: [status ? 'Status ' + status.id : '', notes ? 'Note edited' : '', follow ? 'Follow-up ' + follow.value.method_id : '',
            moving ? 'Credit moved from ' + from + ' to ' + moving.id + (judgesMoved ? ' with ' + judgesMoved + ' judge(s)' : '') : ''].filter(String).join(', ')
        });
        SpreadsheetApp.flush(); // saved to the sheet before the id is kept (see logInvite)
        rememberRequest(rk, { ok: true });
        remembered = true;
        return { ok: true, judges: judgesMoved };
      });
    } catch (e) {
      if (remembered) forgetRequest(rk); // the save didn't go through after all (the flush failed): not done
      throw e;
    }
    if (!done.ok) return done;
    // A judge moved: the club board and public totals are read again, now that the sheet has the move (see logInvite).
    if (done.judges) ['public-stats:v1', 'club-board:v1'].forEach(function (k) { CacheService.getScriptCache().remove(k); });
    return cachedBuild(g.s, actorId);
  }

  /** The club ask goal, as on the hub's Club goals tile: asks per student x active students (parents never change it). */
  function clubAskGoal(roster) {
    return studentGoals(Db.config().values, roster).asksPerStudent * activeStudents(roster).length;
  }

  return { hubData: hubData, hubFor: hubFor, logInvite: logInvite, updateInvite: updateInvite, studentGoals: studentGoals, clubAskGoal: clubAskGoal };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function hubData(token, actorId) { return publicCall_(function () { return InvitesApi.hubData(token, actorId); }); }
function logInvite(token, actorId, entry, confirmDuplicate, requestId) {
  return publicCall_(function () { return InvitesApi.logInvite(token, actorId, entry, confirmDuplicate, requestId); });
}
function updateInvite(token, actorId, inviteId, change, requestId) {
  return publicCall_(function () { return InvitesApi.updateInvite(token, actorId, inviteId, change, requestId); });
}
