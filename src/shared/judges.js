/**
 * Registered judges an admin enters by hand from the NCFCA sign-up list: checking an entry, the list the admin
 * screens show, the club totals, and finding the invite a registered judge came from.
 * Pure: works on rows already read from the sheet. Runs in Apps Script (global `Judges`) and Node (require).
 *
 * A judge is never deleted, only made inactive, so the AuditLog and Matches rows still point at a real row.
 * "Referred by" is a Matches row (method "manual", or "auto" when the daily refresh credited the only family whose
 * ask matches); a blank credited_to_id means unassigned.
 * Email and phone are seen only on the admin screens; the big screen shows names, type, and slots only.
 */
var Judges = (function () {
  'use strict';

  var A = typeof Access !== 'undefined' ? Access : require('./access.js');
  var MAX = { name: 60, phone: 30, slots: 99 };

  function text(v) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }
  function fail(message) { return { ok: false, message: message }; }
  function digits(v) { return String(v || '').replace(/[^0-9]/g, ''); }
  function isOn(v) { return trimmed(v).toUpperCase() !== 'FALSE'; } // blank counts as active, like a row typed into the sheet

  /** Active rows only (made inactive = removed from the list and the totals). Imported rows count too. */
  function activeRows(rows) {
    return (rows || []).filter(function (r) { return r && trimmed(r.id) && isOn(r.active); });
  }

  /** Full name for "Referred by": first and last name, or the initial for someone saved before full last names. */
  function fullName(r) {
    if (!r) return '';
    var last = text(r.last_name) || (text(r.last_initial) ? text(r.last_initial) + '.' : '');
    return (text(r.first_name) + ' ' + last).trim();
  }

  /** Roster members who can be credited: active, valid, with a family (students and parents) or students without one. */
  function referrers(roster) {
    return (roster || []).filter(function (r) { return A.isValidMember(r) && (r.role === 'student' || r.role === 'parent'); })
      .map(function (r) { return { id: trimmed(r.id), name: fullName(r), role: r.role, family_id: trimmed(r.family_id) }; })
      .sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0; });
  }

  /** '' (unassigned) or the id of someone in referrers(roster); anything else is refused. */
  function checkReferrer(id, roster) {
    var want = typeof id === 'string' ? id.trim() : '';
    if (!want) return { ok: true, value: '' };
    var ok = referrers(roster).some(function (p) { return p.id === want; });
    return ok ? { ok: true, value: want } : fail('Pick who referred them from the list, or Unassigned.');
  }

  /**
   * Checks one judge from the entry form. input: { id, first_name, last_name, judge_type_id, email, phone,
   * referred_by_id, slots, date_registered }. opts: { rows (RegisteredJudges), judgeTypes, roster, matches, today,
   * recruitingStart }. An edit may keep the judge's current type, referrer, and date registered even if since retired,
   * made inactive, or (for the date) outside today's allowed range.
   * date_registered (issue 66): the day they signed up on NCFCA, 'YYYY-MM-DD', blank = today; from the recruiting start
   * to today. Saved in the first_seen_date column.
   * Returns { ok: true, value, referred_by_id } or { ok: false, message }.
   */
  function validate(input, opts) {
    var e = input && typeof input === 'object' ? input : {};
    var o = opts || {};
    var id = typeof e.id === 'string' ? e.id.trim() : '';
    var old = id ? activeRows(o.rows).filter(function (r) { return trimmed(r.id) === id; })[0] : null;
    if (id && !old) return fail('That judge wasn’t found. Please reload the list.');
    var last = text(e.last_name), first = text(e.first_name);
    if (!last) return fail('Please enter a last name.');
    if (!first) return fail('Please enter a first name.');
    if (last.length > MAX.name || first.length > MAX.name) return fail('Names can be up to 60 letters.');
    var typeId = typeof e.judge_type_id === 'string' ? e.judge_type_id.trim() : '';
    // An edit may keep a judge type that has since been retired; a new judge or a changed type needs an active one.
    var keepType = !!old && typeId !== '' && typeId === typeIdFor(old, o.judgeTypes);
    var type = (o.judgeTypes || []).filter(function (t) { return trimmed(t.id) === typeId && (keepType || A.isActive(t)); })[0];
    if (!type && keepType) type = { label: old.judge_type };
    if (!type) return fail('Pick a judge type.');
    var emailText = text(e.email);
    var email = emailText ? A.normalizeEmail(emailText) : '';
    if (emailText && !email) return fail('That email doesn’t look right. You can leave it blank.');
    var phone = text(e.phone);
    if (phone && (phone.length > MAX.phone || !/^[0-9 ()+.\-]+$/.test(phone) || digits(phone).length < 7 || digits(phone).length > 15)) {
      return fail('That phone number doesn’t look right. You can leave it blank.');
    }
    var slotsText = trimmed(e.slots);
    if (!/^\d+$/.test(slotsText) || Number(slotsText) > MAX.slots) return fail('Slots must be a whole number from 0 to 99.');
    // An edit may also keep a referrer who has since left the roster's active list (opts.matches says who it was).
    var wantRef = typeof e.referred_by_id === 'string' ? e.referred_by_id.trim() : '';
    var oldRef = old ? (referrerOf(o.matches)[id] || '') : '';
    var ref = wantRef && wantRef === oldRef ? { ok: true, value: oldRef } : checkReferrer(e.referred_by_id, o.roster);
    if (!ref.ok) return ref;
    var date = checkDate(e.date_registered, old ? trimmed(old.first_seen_date) : null, trimmed(o.today), trimmed(o.recruitingStart));
    if (!date.ok) return date;
    return {
      ok: true,
      value: {
        first_name: first, last_name: last, judge_type_id: typeId, judge_type: text(type.label), email: email, phone: phone,
        slots: String(Number(slotsText)), first_seen_date: date.value
      },
      referred_by_id: ref.value
    };
  }

  function isDay(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var d = new Date(v + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }

  /**
   * Date registered: a real day from the recruiting start to today, or the judge's saved date. Blank means today for a
   * new judge (saved === null); on an edit, blank keeps the saved value, so a judge with no usable date (typed into the
   * sheet) isn't quietly moved to today. Before recruiting starts, earlier days are allowed (the chart counts them from
   * the start), so judges can still be added during setup.
   */
  function checkDate(input, saved, today, start) {
    var typed = trimmed(input);
    if (!typed && saved !== null) return { ok: true, value: saved };
    var want = typed || today;
    if (!want) return { ok: true, value: '' }; // no date and no today given: counts from the recruiting start
    if (!isDay(want)) return fail('Date registered doesn\u2019t look right. Pick a date.');
    if (saved && want === saved) return { ok: true, value: want }; // an edit keeps its date as it was
    if (isDay(today) && want > today) return fail('Date registered can\u2019t be in the future.');
    if (isDay(start) && want < start && !(isDay(today) && today < start)) {
      return fail('Date registered can\u2019t be before recruiting started (' + start + ').');
    }
    return { ok: true, value: want };
  }

  /** The current referrer of each judge: the first Matches row for it (as the board credits slots). */
  function referrerOf(matches) {
    var by = Object.create(null), first = matchOf(matches);
    Object.keys(first).forEach(function (rid) { by[rid] = trimmed(first[rid].credited_to_id); });
    return by;
  }

  /**
   * The judge type id for a row. Rows entered before judge_type_id existed (or typed into the sheet) only have the
   * type's name, so that name is matched to a type (active first), case and spaces ignored. '' when nothing matches.
   */
  function typeIdFor(row, judgeTypes) {
    var id = trimmed(row && row.judge_type_id);
    if (id) return id;
    var name = text(row && row.judge_type).toLowerCase();
    if (!name) return '';
    var same = (judgeTypes || []).filter(function (t) { return trimmed(t.id) && text(t.label).toLowerCase() === name; });
    var pick = same.filter(function (t) { return A.isActive(t); })[0] || same[0];
    return pick ? trimmed(pick.id) : '';
  }

  /** The admin list: active judges with who referred them ('' = unassigned), sorted by last name. */
  function list(rows, matches, roster, judgeTypes) {
    var ref = referrerOf(matches), first = matchOf(matches);
    var names = Object.create(null);
    (roster || []).forEach(function (r) { if (r && trimmed(r.id)) names[trimmed(r.id)] = fullName(r); });
    return activeRows(rows).map(function (r) {
      var id = trimmed(r.id), by = ref[id] || '';
      var n = Number(trimmed(r.slots));
      return {
        id: id, first_name: text(r.first_name), last_name: text(r.last_name), judge_type_id: typeIdFor(r, judgeTypes),
        judge_type: text(r.judge_type), email: text(r.email), phone: text(r.phone),
        slots: isFinite(n) && n > 0 ? Math.floor(n) : 0, referred_by_id: by, referred_by: by ? (names[by] || 'Not on the roster') : '',
        date_registered: isDay(trimmed(r.first_seen_date)) ? trimmed(r.first_seen_date) : '',
        linked: !!(first[id] && trimmed(first[id].invite_id)), // tied to an ask someone logged
        auto: !!(by && first[id] && trimmed(first[id].method) === 'auto') // credited by the refresh, not an admin
      };
    }).sort(function (a, b) {
      var x = (a.last_name + ' ' + a.first_name).toLowerCase(), y = (b.last_name + ' ' + b.first_name).toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }

  /** Club totals for the public page: active judges and their slots. */
  function totals(rows) {
    var judges = 0, slots = 0;
    activeRows(rows).forEach(function (r) {
      judges++;
      var n = Number(trimmed(r.slots));
      if (isFinite(n) && n > 0) slots += Math.floor(n);
    });
    return { judges: judges, slots: slots };
  }

  /**
   * What one recruiter brought in, from the Registered judges list: { judges, slots, no_slots }. A judge counts for
   * whoever the first Matches row credits (as the board does), so a parent's referrals count for the parent only, not
   * for a student. A removed judge counts for no one. A 0-slot judge counts as a judge but adds no slots, and is listed
   * in no_slots (first name and last initial only) so the recruiter can follow up.
   */
  function creditFor(rows, matches, creditedId) {
    var who = trimmed(creditedId), ref = referrerOf(matches), out = { judges: 0, slots: 0, no_slots: [] };
    if (!who) return out;
    activeRows(rows).forEach(function (r) {
      if (ref[trimmed(r.id)] !== who) return;
      var n = Number(trimmed(r.slots));
      n = isFinite(n) && n > 0 ? Math.floor(n) : 0;
      out.judges++;
      out.slots += n;
      if (!n) out.no_slots.push({ first_name: text(r.first_name), last_initial: text(r.last_name).charAt(0).toUpperCase() });
    });
    return out;
  }

  /**
   * The invite this judge most likely came from: one credited to the referrer (or, for a parent, to anyone in their
   * family) with the same email, the same phone digits, or the same full name. Returns the invite row or null.
   */
  function findInvite(judge, referrerId, invites, roster) {
    var who = trimmed(referrerId);
    if (!who || !judge) return null;
    var me = (roster || []).filter(function (r) { return trimmed(r.id) === who; })[0];
    var ids = Object.create(null);
    ids[who] = true;
    if (me && me.role === 'parent' && trimmed(me.family_id)) {
      (roster || []).forEach(function (r) { if (trimmed(r.family_id) === trimmed(me.family_id)) ids[trimmed(r.id)] = true; });
    }
    return (invites || []).filter(function (inv) {
      return !!inv && !!ids[trimmed(inv.credited_to_id)] && samePerson(judge, inv);
    })[0] || null;
  }

  /**
   * The same person: same email, the same phone digits (7 or more), or the same full name (case ignored). A full-name
   * match where both have an email (or both a phone) and they differ is not sure enough: it goes to Needs review
   * (nearPerson) instead.
   */
  function samePerson(judge, inv) {
    if (!judge || !inv) return false;
    var email = A.normalizeEmail(judge.email || ''), invEmail = A.normalizeEmail(inv.email || '');
    if (email && invEmail === email) return true;
    var phone = digits(judge.phone), invPhone = digits(inv.phone);
    if (phone.length >= 7 && invPhone === phone) return true;
    if (!sameName(judge, inv)) return false;
    return !(email && invEmail) && !(phone.length >= 7 && invPhone.length >= 7);
  }

  function nameKey(v) { return text(v).toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, ''); }
  function sameName(a, b) {
    var first = nameKey(a.first_name), last = nameKey(a.last_name);
    return !!(first && last) && nameKey(b.first_name) === first && nameKey(b.last_name) === last;
  }

  // Common nicknames, so Bob and Robert count as a close match. Each group is one name and its short forms.
  var NICK = ['robert bob rob bobby robbie', 'william bill will billy liam', 'james jim jimmy jamie', 'michael mike mick mickey',
    'richard rick dick rich ricky', 'thomas tom tommy', 'joseph joe joey', 'charles chuck charlie chas', 'elizabeth liz beth betsy lizzie eliza libby',
    'margaret maggie meg peggy marge', 'katherine kate kathy katie kat catherine kathryn', 'jennifer jen jenny', 'patricia pat patty trish',
    'daniel dan danny', 'david dave davey', 'edward ed eddie ted ned', 'anthony tony', 'christopher chris', 'matthew matt', 'andrew andy drew',
    'steven steve stephen', 'jonathan jon john johnny jack', 'benjamin ben benny', 'samuel sam sammy', 'susan sue susie suzanne',
    'deborah deb debbie', 'rebecca becky becca', 'kimberly kim', 'barbara barb barbie', 'nicholas nick nicky', 'gregory greg',
    'timothy tim timmy', 'kenneth ken kenny', 'ronald ron ronnie', 'donald don donnie', 'lawrence larry', 'gerald jerry', 'alexander alex al',
    'alexandra alex sandra sandy', 'victoria vicky tori', 'abigail abby', 'theodore ted teddy theo', 'douglas doug', 'frederick fred freddie'];
  var NICKS = Object.create(null);
  NICK.forEach(function (g, i) { g.split(' ').forEach(function (n) { (NICKS[n] = NICKS[n] || []).push(i); }); });

  function firstNear(a, b) {
    if (!a || !b) return false;
    if (a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0) return true; // Kate / Katelyn, or just an initial
    if (a.length >= 3 && b.length >= 3 && a.slice(0, 3) === b.slice(0, 3)) return true;
    return (NICKS[a] || []).some(function (g) { return (NICKS[b] || []).indexOf(g) >= 0; });
  }

  /**
   * A close match an admin should look at: not samePerson, but the same last name with a similar first name (Bob and
   * Robert, an initial, the same first 3 letters), or the same full name with a different email or phone.
   */
  function nearPerson(judge, inv) {
    if (!judge || !inv || samePerson(judge, inv)) return false;
    var last = nameKey(judge.last_name);
    return !!last && nameKey(inv.last_name) === last && firstNear(nameKey(judge.first_name), nameKey(inv.first_name));
  }

  /** The first Matches row for each judge (the one that credits it), by judge id. */
  function matchOf(matches) {
    var by = Object.create(null);
    (matches || []).forEach(function (m) {
      var rid = trimmed(m && m.registered_judge_id);
      if (rid && !(rid in by)) by[rid] = m;
    });
    return by;
  }

  /**
   * Speed (Dec 20 2026): the invites that could be the same person as a judge, or a close match, found by lookup
   * instead of checking every invite against every judge. Every samePerson or nearPerson match shares the judge's
   * email, phone digits (7 or more), or last name, so the candidates always include them all, in the invites' own
   * order. Callers still apply samePerson / nearPerson to the candidates, so the rules and results are unchanged.
   * Returns a function: judge -> invites.
   */
  function candidates(invites) {
    var list = invites || [], byEmail = Object.create(null), byPhone = Object.create(null), byLast = Object.create(null);
    var put = function (map, key, i) { if (key) (map[key] = map[key] || []).push(i); };
    list.forEach(function (x, i) {
      if (!x) return;
      put(byEmail, A.normalizeEmail(x.email || ''), i);
      var p = digits(x.phone);
      put(byPhone, p.length >= 7 ? p : '', i);
      put(byLast, nameKey(x.last_name), i);
    });
    return function (judge) {
      if (!judge) return [];
      var seen = Object.create(null), at = [];
      var add = function (found) { (found || []).forEach(function (i) { if (!seen[i]) { seen[i] = true; at.push(i); } }); };
      var email = A.normalizeEmail(judge.email || ''), phone = digits(judge.phone), last = nameKey(judge.last_name);
      if (email) add(byEmail[email]);
      if (phone.length >= 7) add(byPhone[phone]);
      if (last) add(byLast[last]);
      return at.sort(function (a, b) { return a - b; }).map(function (i) { return list[i]; });
    };
  }

  /** Active judges who are the same person as this invite (an ask being logged): their ids. */
  function judgesFor(invite, rows) {
    return activeRows(rows).filter(function (r) { return samePerson(r, invite); }).map(function (r) { return trimmed(r.id); });
  }

  /**
   * The daily refresh: which asks to mark Registered and which judges to link to an ask. Pure; the server applies it.
   * only: optional { judgeId: true } to look at some judges only.
   * - A judge with a "Referred by": that person's (or, for a parent, their family's) matching invite (findInvite) is
   *   marked Registered, and linked to the judge if no invite is linked yet. Who is credited never changes.
   * - An unassigned judge: if every matching invite belongs to one family (or one person with no family), the judge is
   *   credited to whoever logged the earliest one (method "auto"). Invites from two or more families, or only from
   *   people who can't be credited, leave the judge unassigned for an admin.
   * Every invite that is the same person as an active judge is marked Registered, whoever the judge is credited to
   * (Owner, Dec 8): the person did register; the credit is a separate question. Never un-marks an invite.
   * kept: optional { judgeId: key } of "Keep as is" choices (autoKey): a judge an admin set to Unassigned isn't credited
   * again for the same asks. Returns { marks: [inviteId], links: [{ judge_id, invite_id, credited_to_id, auto }] }.
   */
  function refreshPlan(rows, matches, invites, roster, only, kept) {
    var first = matchOf(matches);
    var who = Object.create(null);
    referrers(roster).forEach(function (p) { who[p.id] = p; });
    var groupOf = function (id) { return who[id].family_id ? 'f:' + who[id].family_id : 'p:' + id; };
    var marks = [], seen = Object.create(null), links = [];
    var mark = function (inv) {
      var iid = trimmed(inv.id);
      if (iid && !seen[iid]) { seen[iid] = true; marks.push(iid); }
    };
    var near = candidates(invites);
    activeRows(rows).forEach(function (r) {
      var id = trimmed(r.id);
      if (only && !only[id]) return;
      var m = first[id];
      var ref = m ? trimmed(m.credited_to_id) : '';
      var maybe = near(r);
      maybe.forEach(function (x) { if (x && trimmed(x.id) && samePerson(r, x)) mark(x); });
      if (ref) {
        var inv = findInvite(r, ref, maybe, roster);
        if (inv && trimmed(inv.id) && !trimmed(m.invite_id)) links.push({ judge_id: id, invite_id: trimmed(inv.id), credited_to_id: ref, auto: false });
        return;
      }
      var found = maybe.filter(function (x) { return x && trimmed(x.id) && who[trimmed(x.credited_to_id)] && samePerson(r, x); });
      if (!found.length) return;
      var groups = Object.create(null), n = 0;
      found.forEach(function (x) { var g = groupOf(trimmed(x.credited_to_id)); if (!groups[g]) { groups[g] = true; n++; } });
      if (n !== 1) return; // more than one family: an admin picks
      if (kept && kept[id] === keyOf('auto', found)) return; // an admin set this judge to Unassigned for these asks
      found.sort(function (a, b) { var x = String(a.created_at || ''), y = String(b.created_at || ''); return x < y ? -1 : x > y ? 1 : 0; });
      links.push({ judge_id: id, invite_id: trimmed(found[0].id), credited_to_id: trimmed(found[0].credited_to_id), auto: true });
    });
    return { marks: marks, links: links };
  }

  function keyOf(kind, invites) {
    return kind + ':' + invites.map(function (x) { return trimmed(x.id); }).sort().join(',');
  }

  /** Family (or the person, with no family) of a roster id: who counts as "one family". */
  function groupFn(roster) {
    var by = Object.create(null);
    (roster || []).forEach(function (r) { if (r && trimmed(r.id)) by[trimmed(r.id)] = trimmed(r.family_id); });
    return function (id) { var f = by[trimmed(id)]; return f ? 'f:' + f : 'p:' + trimmed(id); };
  }

  /**
   * The key the refresh would auto-credit an unassigned judge under ('auto:<invite ids>'), or '' if it wouldn't. When an
   * admin sets a judge to Unassigned, this key is kept so the refresh leaves that judge alone until new asks match.
   */
  function autoKey(judge, invites, roster) {
    var ok = Object.create(null), group = groupFn(roster);
    referrers(roster).forEach(function (p) { ok[p.id] = true; });
    var found = (invites || []).filter(function (x) { return x && trimmed(x.id) && ok[trimmed(x.credited_to_id)] && samePerson(judge, x); });
    var groups = Object.create(null), n = 0;
    found.forEach(function (x) { var g = group(x.credited_to_id); if (!groups[g]) { groups[g] = true; n++; } });
    return n === 1 ? keyOf('auto', found) : '';
  }

  /**
   * Needs review: judges an admin should look at, by kind.
   * A judge credited to someone and linked to an ask that still exists is settled and never listed.
   * - conflict: credited to someone, but only another family's ask matches (none from the referrer's family).
   * - families: unassigned, and asks from two or more families match.
   * - close: no exact match where one is wanted, but a close one (nearPerson).
   * Candidates are asks from people who can be credited. kept: { judgeId: key } of "Keep as is" choices; an item whose
   * key matches is left out, so it comes back only when the asks change.
   * Returns [{ judge_id, kind, key, invite_ids }].
   */
  function reviewItems(rows, matches, invites, roster, kept) {
    var ref = referrerOf(matches), first = matchOf(matches), ok = Object.create(null), group = groupFn(roster), out = [];
    var ids = Object.create(null);
    (invites || []).forEach(function (x) { if (x && trimmed(x.id)) ids[trimmed(x.id)] = true; });
    referrers(roster).forEach(function (p) { ok[p.id] = true; });
    var canBe = function (x) { return x && trimmed(x.id) && ok[trimmed(x.credited_to_id)]; };
    var lookup = candidates(invites);
    activeRows(rows).forEach(function (r) {
      var id = trimmed(r.id), by = ref[id] || '';
      if (by && first[id] && ids[trimmed(first[id].invite_id)]) return; // linked to an ask (a refresh or an admin's pick): settled
      var maybe = lookup(r), can = maybe.filter(canBe);
      var exact = can.filter(function (x) { return samePerson(r, x); });
      var near = can.filter(function (x) { return nearPerson(r, x); });
      var item = null;
      if (by) {
        var mine = maybe.filter(function (x) { return x && group(x.credited_to_id) === group(by) && samePerson(r, x); });
        var others = exact.filter(function (x) { return group(x.credited_to_id) !== group(by); });
        if (!mine.length && others.length) item = { kind: 'conflict', list: others };
        else if (!mine.length && near.length) item = { kind: 'close', list: near };
      } else if (exact.length) {
        var g = Object.create(null), n = 0;
        exact.forEach(function (x) { var k = group(x.credited_to_id); if (!g[k]) { g[k] = true; n++; } });
        if (n > 1) item = { kind: 'families', list: exact };
      } else if (near.length) {
        item = { kind: 'close', list: near };
      }
      if (!item) return;
      var key = keyOf(item.kind, item.list);
      if (kept && kept[id] === key) return;
      out.push({ judge_id: id, kind: item.kind, key: key, invite_ids: item.list.map(function (x) { return trimmed(x.id); }) });
    });
    return out;
  }

  /**
   * For a recruiter's hub: Registered invites (statuses: Statuses rows) that match an active judge credited to someone outside their family, or to no one
   * yet. { inviteId: 'other' | 'undecided' }. Says only "another family", never who (Owner, Dec 8).
   * actorId: the person being recruited as; their family (if any) counts as theirs.
   */
  function creditNotes(myInvites, rows, matches, roster, actorId, statuses) {
    var registered = Object.create(null); // only Registered asks get a note (an Asked one may not be this person)
    (statuses || []).forEach(function (st) { if (st && trimmed(st.stage).toLowerCase() === 'registered') registered[trimmed(st.id)] = true; });
    var ref = referrerOf(matches), fam = Object.create(null), me = trimmed(actorId);
    var meRow = (roster || []).filter(function (r) { return trimmed(r.id) === me; })[0];
    var famId = meRow ? trimmed(meRow.family_id) : '';
    fam[me] = true;
    if (famId) (roster || []).forEach(function (r) { if (trimmed(r.family_id) === famId) fam[trimmed(r.id)] = true; });
    var judges = activeRows(rows), out = Object.create(null);
    (myInvites || []).forEach(function (inv) {
      var iid = trimmed(inv && inv.id);
      if (!iid || !registered[trimmed(inv.status_id)]) return;
      var notes = judges.filter(function (r) { return samePerson(r, inv); }).map(function (r) {
        var by = ref[trimmed(r.id)] || '';
        return !by ? 'undecided' : fam[by] ? '' : 'other';
      });
      if (!notes.length || notes.indexOf('') >= 0) return; // a judge credited to this family: nothing to say
      out[iid] = notes.indexOf('undecided') >= 0 ? 'undecided' : 'other';
    });
    return out;
  }

  /**
   * For a recruiter's hub: slots each Registered invite's judge signed up for, from the admin's Registered judges list.
   * { inviteId: slots }. Shown whoever the judge is credited to (Owner, Dec 11); several matching judges add up.
   * A judge matches by samePerson or by an admin's link in Matches (a close match settled in Needs review).
   * A Registered invite with no matching active judge gets no entry (no slot line until the judge is on the list).
   */
  function slotCounts(myInvites, rows, statuses, matches) {
    var registered = Object.create(null);
    (statuses || []).forEach(function (st) { if (st && trimmed(st.stage).toLowerCase() === 'registered') registered[trimmed(st.id)] = true; });
    var judges = activeRows(rows), first = matchOf(matches), out = Object.create(null);
    var linked = function (r, iid) { var m = first[trimmed(r.id)]; return !!m && trimmed(m.invite_id) === iid; };
    (myInvites || []).forEach(function (inv) {
      var iid = trimmed(inv && inv.id);
      if (!iid || !registered[trimmed(inv.status_id)]) return;
      var hits = judges.filter(function (r) { return samePerson(r, inv) || linked(r, iid); });
      if (!hits.length) return;
      out[iid] = hits.reduce(function (sum, r) {
        var n = Number(trimmed(r.slots));
        return sum + (isFinite(n) && n > 0 ? Math.floor(n) : 0);
      }, 0);
    });
    return out;
  }

  return {
    validate: validate, checkReferrer: checkReferrer, referrers: referrers, list: list, totals: totals,
    creditFor: creditFor, findInvite: findInvite, activeRows: activeRows, fullName: fullName, typeIdFor: typeIdFor,
    samePerson: samePerson, nearPerson: nearPerson, judgesFor: judgesFor, refreshPlan: refreshPlan, creditNotes: creditNotes, slotCounts: slotCounts,
    reviewItems: reviewItems, autoKey: autoKey, candidates: candidates
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Judges;
}
