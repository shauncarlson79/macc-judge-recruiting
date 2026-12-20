/**
 * Club progress for members: student and family standings and club asks per week.
 * Pure: works on rows already read from the sheet. Runs in Apps Script (global `Board`) and Node (require).
 *
 * Only active students count, and invites whose judge type doesn't count toward the goal (current parents) are left
 * out, as on the hub. Standings are kept by asks (the personal target) and by slots (the club target: judge slots on
 * the Registered judges list, credited to who referred each judge; `slots_ready` says whether any are entered yet).
 * Self-reported "said yes" is never shown here (Owner's rule, issue 59): it stays on each recruiter's own hub. Names
 * are first and last name ("First L." if no last name is saved; RFC #67); nothing about the people invited or signed up is returned, only counts.
 *
 * `recent` holds the student and family standings by asks for the last 7 days only: invites logged today or in the 6
 * days before (tournament time zone). Slots stay season-only.
 *
 * Asks a parent logs as "Me" (credited to the parent) count everywhere a club number does (Owner, Dec 7 2026): the club
 * total, club asks each week and over time, and their family's asks. They are not in the student standings and never
 * change any goal; `parent_asks` lets Club progress show the stretch goal (club ask goal + parent asks).
 * `asks_days` is club asks over time: the running total on each day it changed (asks logged before the recruiting
 * start, or with no readable date, count from the start). `people` lists every active student and parent with their
 * asks and slots; forViewer passes it to admins only.
 *
 * `activity` (admins only, Owner Dec 12 2026) is what each active student and parent logged today, in the last 7 days,
 * and in the last 30 days (today plus the 6 or 29 days before, tournament time zone, by the day each row was saved):
 * asks (counted as above, by who they're credited to), follow-ups (Contacts rows after the first one saved with each
 * ask, credited like the ask), and organization contacts (by the person saved on the contact). Counts only.
 */
var Board = (function () {
  'use strict';

  // Looked up when used, not when this file loads: Apps Script loads files alphabetically, so shared/board.js runs
  // before shared/goals.js (scripts/deploy.mjs; the test loader uses the same order).
  function acc() { return typeof Access !== 'undefined' ? Access : require('./access.js'); }
  function goals() { return typeof Goals !== 'undefined' ? Goals : require('./goals.js'); }
  var MAX_WEEKS = 60;
  var RECENT_DAYS = 7;
  var ACTIVITY_DAYS = [1, 7, 30]; // Today, Last 7 days, Last 30 days

  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  function isStudent(r) { return acc().isValidMember(r) && trimmed(r.is_student).toUpperCase() === 'TRUE'; }

  function isParent(r) { return acc().isValidMember(r) && r.role === 'parent' && !isStudent(r); }

  function realDay(s) {
    try { goals().daysBetween(s, s); return true; } catch (e) { return false; }
  }

  /** A stored date or ISO timestamp as YYYY-MM-DD in the tournament time zone, or ''. */
  function dayOf(value, timeZone) {
    var s = trimmed(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return realDay(s) ? s : ''; // a day that doesn't exist (Nov 31) is skipped
    var t = Date.parse(s);
    return isNaN(t) ? '' : goals().todayIn(timeZone || goals().DEFAULT_TZ, new Date(t));
  }

  /** The Monday on or before a YYYY-MM-DD date. */
  function mondayOf(day) {
    var p = day.split('-').map(Number);
    var t = Date.UTC(p[0], p[1] - 1, p[2]);
    var back = (new Date(t).getUTCDay() + 6) % 7;
    return new Date(t - back * 86400000).toISOString().slice(0, 10);
  }

  function addDays(day, n) {
    var p = day.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2]) + n * 86400000).toISOString().slice(0, 10);
  }

  /** Invites that count: credited to a known student, with a judge type that counts toward the goal. */
  function counted(invites, judgeTypes) {
    var off = Object.create(null);
    (judgeTypes || []).forEach(function (t) {
      var id = trimmed(t && t.id);
      if (id && trimmed(t.counts_toward_goal).toUpperCase() === 'FALSE') off[id] = true;
    });
    return (invites || []).filter(function (r) { return r && trimmed(r.id) && !off[trimmed(r.judge_type_id)]; });
  }

  /**
   * Ranks rows by key, then by the other number (highest first). Only rows equal on both share a place (Owner, Dec 13
   * 2026; was key only, so everyone with 0 slots shared one place). `tied` is how many share that place (0 = none).
   * `r_asks` / `r_slots` are what each row gained in the last 7 days (the big screen's green arrows).
   */
  function rank(rows, key, other) {
    var sorted = rows.slice().sort(function (a, b) {
      return (b[key] - a[key]) || (b[other] - a[other]) || ((b.slots || 0) - (a.slots || 0)) || ((b.asks || 0) - (a.asks || 0)) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    });
    var place = 0, lastKey = null, lastOther = null, count = Object.create(null);
    var out = sorted.map(function (r, i) {
      if (r[key] !== lastKey || r[other] !== lastOther) { place = i + 1; lastKey = r[key]; lastOther = r[other]; }
      count[place] = (count[place] || 0) + 1;
      return { id: r.id, name: r.name, value: r[key], other: r[other], asks: r.asks, slots: r.slots, place: place,
        r_asks: r.r_asks || 0, r_slots: r.r_slots || 0 };
    });
    out.forEach(function (r) { r.tied = count[r.place] > 1 ? count[r.place] : 0; });
    return out;
  }

  /** Last-7-days standings: the same ranking, on the recent counts only (slots stay season-only). */
  function recentLists(rows) {
    var recent = rows.map(function (r) { return { id: r.id, name: r.name, asks: r.r_asks, slots: 0 }; }); // no r_* here
    return { by_asks: rank(recent, 'asks', 'slots') };
  }

  /**
   * Activity by person for the admins' chart: [today, last 7 days, last 30 days] counts of asks, follow-ups, and
   * organization contacts for every active student and parent, sorted by name. Rows with no readable day are skipped.
   */
  function activityOf(opts, invites, people, today) {
    var since = ACTIVITY_DAYS.map(function (n) { return today ? addDays(today, 1 - n) : ''; });
    var rows = Object.create(null);
    Object.keys(people).forEach(function (id) {
      var p = people[id];
      rows[id] = { id: id, name: p.name, role: p.role, asks: [0, 0, 0], follow_ups: [0, 0, 0], org_contacts: [0, 0, 0] };
    });
    var add = function (who, kind, value) {
      var r = rows[trimmed(who)], day = dayOf(value, opts.timeZone);
      if (!r || !day || !today || day > today) return;
      since.forEach(function (from, i) { if (day >= from) r[kind][i]++; });
    };
    invites.forEach(function (inv) { add(inv.credited_to_id, 'asks', inv.created_at); });
    // Follow-ups: every contact on an ask after the first, which is saved with the ask itself (src/server/invites.js).
    var creditOf = Object.create(null), seen = Object.create(null);
    (opts.invites || []).forEach(function (inv) { var id = trimmed(inv && inv.id); if (id && !(id in creditOf)) creditOf[id] = trimmed(inv.credited_to_id); });
    (opts.contacts || []).forEach(function (c) {
      var iid = trimmed(c && c.invite_id);
      if (!iid || !(iid in creditOf)) return;
      if (!seen[iid]) { seen[iid] = true; return; }
      add(creditOf[iid], 'follow_ups', c.created_at);
    });
    (opts.orgContacts || []).forEach(function (c) { if (c) add(c.entered_by_id, 'org_contacts', c.created_at); });
    return {
      today: today, since: since,
      people: Object.keys(rows).map(function (k) { return rows[k]; })
        .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; })
    };
  }

  /**
   * Everything the screen shows, for everyone (the viewer's own places are added by `forViewer`).
   * opts: { invites, judgeTypes, roster, families, registered, matches, contacts, orgContacts, recruitingStart, today,
   * timeZone } (statuses, if
   * passed, are ignored: where an invite stands is self-reported and not shown on club screens)
   */
  function build(opts) {
    // Blank or space-only ids are skipped everywhere, so stray rows never get lumped together under ''.
    var students = (opts.roster || []).filter(isStudent);
    var byId = Object.create(null);
    students.forEach(function (r) {
      var id = trimmed(r.id);
      if (id) byId[id] = { id: id, name: acc().displayName(r), family: trimmed(r.family_id), asks: 0, slots: 0, r_asks: 0, r_slots: 0 };
    });
    // Active parents: their own asks and the slots of judges they referred (Admin-only "Everyone's asks and slots").
    var parents = Object.create(null);
    (opts.roster || []).filter(isParent).forEach(function (r) {
      var id = trimmed(r.id);
      if (id && !byId[id]) parents[id] = { id: id, name: acc().displayName(r), family: trimmed(r.family_id), asks: 0, slots: 0, r_asks: 0, r_slots: 0 };
    });
    var actPeople = Object.create(null);
    Object.keys(byId).forEach(function (k) { actPeople[k] = { name: byId[k].name, role: 'student' }; });
    Object.keys(parents).forEach(function (k) { actPeople[k] = { name: parents[k].name, role: 'parent' }; });
    var countedInvites = [];
    var perWeek = Object.create(null), perDay = Object.create(null);
    var total = 0, parentAsks = 0;
    var start = /^\d{4}-\d{2}-\d{2}$/.test(trimmed(opts.recruitingStart)) && realDay(trimmed(opts.recruitingStart)) ? trimmed(opts.recruitingStart) : '';
    var today = /^\d{4}-\d{2}-\d{2}$/.test(trimmed(opts.today)) && realDay(trimmed(opts.today)) ? trimmed(opts.today) : '';
    var since = today ? addDays(today, 1 - RECENT_DAYS) : '';
    counted(opts.invites, opts.judgeTypes).forEach(function (inv) {
      var cid = trimmed(inv.credited_to_id), who = byId[cid] || parents[cid];
      if (!who) return; // credited to someone no longer an active student or parent
      countedInvites.push(inv);
      total++;
      if (!byId[cid]) parentAsks++;
      who.asks++;
      var day = dayOf(inv.created_at, opts.timeZone);
      if (day) { var wk = mondayOf(day); perWeek[wk] = (perWeek[wk] || 0) + 1; }
      var onDay = !day || (start && day < start) ? start : day;
      if (onDay) perDay[onDay] = (perDay[onDay] || 0) + 1;
      if (day && since && day >= since && day <= today) {
        who.r_asks++;
      }
    });
    // Slots: each signed-up judge's slots count once, by the first match for them: an active student's row, or for a
    // parent, their family's total only. A judge removed from the list (active FALSE) counts for no one.
    var slotsOf = Object.create(null), seenOn = Object.create(null), registered = false, totalSlots = 0, recentSlots = 0, done = Object.create(null);
    (opts.registered || []).forEach(function (r) {
      var id = trimmed(r && r.id), n = Number(trimmed(r && r.slots));
      if (!id || trimmed(r.active).toUpperCase() === 'FALSE') return;
      registered = true;
      if (isFinite(n) && n > 0) { slotsOf[id] = Math.floor(n); seenOn[id] = dayOf(r.first_seen_date, opts.timeZone); }
    });
    // A judge's slots are new for the credited person when the later of "Date registered" and the day the credit was
    // decided falls in the last 7 days. A day that can't be read never counts as new.
    var isRecent = function (rid, m) {
      var reg = seenOn[rid], dec = dayOf(m && m.decided_at, opts.timeZone);
      var day = reg && dec ? (reg > dec ? reg : dec) : (reg || dec);
      return Boolean(day && since && day >= since && day <= today);
    };
    var parentFam = Object.create(null), famExtra = Object.create(null);
    (opts.roster || []).forEach(function (r) {
      if (r && r.role === 'parent' && acc().isValidMember(r) && trimmed(r.id) && trimmed(r.family_id)) parentFam[trimmed(r.id)] = trimmed(r.family_id);
    });
    (opts.matches || []).forEach(function (m) {
      var rid = trimmed(m && m.registered_judge_id), cid = trimmed(m && m.credited_to_id);
      if (!rid || !cid || done[rid] || !slotsOf[rid] || !(byId[cid] || parents[cid] || parentFam[cid])) return;
      done[rid] = true;
      var fresh = isRecent(rid, m) ? slotsOf[rid] : 0;
      if (byId[cid]) { byId[cid].slots += slotsOf[rid]; byId[cid].r_slots += fresh; }
      else {
        // A parent's own row always gets the slots (review on #71); their family only when one is set.
        if (parents[cid]) { parents[cid].slots += slotsOf[rid]; parents[cid].r_slots += fresh; }
        if (parentFam[cid]) {
          var pf = parentFam[cid];
          famExtra[pf] = famExtra[pf] || { slots: 0, r_slots: 0 };
          famExtra[pf].slots += slotsOf[rid];
          famExtra[pf].r_slots += fresh;
        }
      }
      totalSlots += slotsOf[rid];
      recentSlots += fresh;
    });
    var people = Object.keys(byId).map(function (k) { return byId[k]; });
    var famName = Object.create(null);
    (opts.families || []).forEach(function (f) {
      var id = trimmed(f && f.id);
      if (id && acc().isActive(f)) famName[id] = trimmed(f.name);
    });
    var fams = Object.create(null);
    people.forEach(function (p) {
      if (!famName[p.family]) return;
      var f = fams[p.family] = fams[p.family] || { id: p.family, name: famName[p.family], asks: 0, slots: 0, r_asks: 0, r_slots: 0 };
      f.asks += p.asks;
      f.slots += p.slots;
      f.r_asks += p.r_asks;
      f.r_slots += p.r_slots;
    });
    Object.keys(famExtra).forEach(function (id) {
      if (!famName[id]) return;
      var f = fams[id] = fams[id] || { id: id, name: famName[id], asks: 0, slots: 0, r_asks: 0, r_slots: 0 };
      f.slots += famExtra[id].slots;
      f.r_slots += famExtra[id].r_slots;
    });
    // A parent's own asks add to their family, the same way the judges they refer add to its slots.
    Object.keys(parents).forEach(function (k) {
      var p = parents[k];
      if (!famName[p.family] || (!p.asks && !p.r_asks)) return;
      var f = fams[p.family] = fams[p.family] || { id: p.family, name: famName[p.family], asks: 0, slots: 0, r_asks: 0, r_slots: 0 };
      f.asks += p.asks;
      f.r_asks += p.r_asks;
    });
    var asksDays = [], running = 0;
    Object.keys(perDay).sort().forEach(function (d) {
      if (today && d > today) return; // a clock set ahead never draws past today
      running += perDay[d];
      asksDays.push({ date: d, asks: running });
    });
    var everyone = people.map(function (p) { return { id: p.id, name: p.name, role: 'student', asks: p.asks, slots: p.slots }; })
      .concat(Object.keys(parents).map(function (k) { var p = parents[k]; return { id: p.id, name: p.name, role: 'parent', asks: p.asks, slots: p.slots }; }))
      .sort(function (a, b) { return (b.asks - a.asks) || (b.slots - a.slots) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
    var famList = Object.keys(fams).map(function (k) { return fams[k]; });
    var weeks = [];
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed(opts.recruitingStart)) && /^\d{4}-\d{2}-\d{2}$/.test(trimmed(opts.today))) {
      for (var w = mondayOf(opts.recruitingStart), last = mondayOf(opts.today); w <= last && weeks.length < MAX_WEEKS; w = addDays(w, 7)) {
        weeks.push({ start: w, asks: perWeek[w] || 0 });
      }
    }
    return {
      total_asks: total,
      parent_asks: parentAsks,
      asks_days: asksDays,
      people: everyone,
      total_slots: totalSlots,
      slots_ready: registered,
      // Active students with no asks and no slots yet: shown on the big screen as one number, never by name.
      students_waiting: people.filter(function (p) { return !p.asks && !p.slots; }).length,
      // The last 7 days, club-wide (big screen "this week" strip): asks logged, slots newly credited, students with an ask.
      week: {
        asks: people.concat(Object.keys(parents).map(function (k) { return parents[k]; })).reduce(function (n, p) { return n + p.r_asks; }, 0),
        slots: recentSlots,
        active_students: people.filter(function (p) { return p.r_asks > 0 || p.r_slots > 0; }).length
      },
      weeks: weeks,
      students: { by_asks: rank(people, 'asks', 'slots'), by_slots: rank(people, 'slots', 'asks') },
      families: { by_asks: rank(famList, 'asks', 'slots'), by_slots: rank(famList, 'slots', 'asks') },
      recent: { since: since, students: recentLists(people), families: recentLists(famList) },
      activity: activityOf(opts, countedInvites, actPeople, today)
    };
  }

  /**
   * Shapes a built board for one viewer: every student and every family, season and last 7 days alike (Owner, Dec 9
   * 2026; was top 10 students and top 5 families). The viewer's own students and family are flagged `you` in place.
   * `you` (rows below a cut) stays in the shape, always empty, so older screens still read it. The big screen keeps
   * its own top 10 / top 5 on the client.
   */
  function forViewer(board, mine, myFamily, admin) {
    var fam = myFamily ? [myFamily] : [];
    var all = function (list, ids) {
      return { top: (list || []).map(function (r) {
        var o = {};
        Object.keys(r).forEach(function (k) { o[k] = r[k]; });
        if (ids.indexOf(r.id) >= 0) o.you = true;
        return o;
      }), you: [] };
    };
    var lists = function (from, ids) {
      from = from || {};
      return { by_asks: all(from.by_asks, ids), by_slots: all(from.by_slots, ids) };
    };
    var r = board.recent || {}, rst = r.students || {}, rfa = r.families || {};
    var out = {
      total_asks: board.total_asks, parent_asks: board.parent_asks || 0, asks_days: board.asks_days || [],
      total_slots: board.total_slots || 0, slots_ready: Boolean(board.slots_ready),
      students_waiting: board.students_waiting || 0,
      week: board.week || { asks: 0, slots: 0, active_students: 0 },
      weeks: board.weeks,
      students: lists(board.students, mine), families: lists(board.families, fam),
      recent: { since: r.since || '', students: { by_asks: all(rst.by_asks, mine) }, families: { by_asks: all(rfa.by_asks, fam) } }
    };
    if (admin) {
      out.people = board.people || []; // every person's asks and slots: admins only (Owner, Dec 7 2026)
      out.activity = board.activity || null; // activity by person: admins only (Owner, Dec 12 2026)
    }
    return out;
  }

  /**
   * build().total_asks on its own, without the rest of the board: counted invites credited to an active student or
   * parent. The hub's club asks tile uses it when the cached board has expired (speed review, Dec 20 2026).
   */
  function totalAsks(invites, judgeTypes, roster) {
    var who = Object.create(null);
    (roster || []).forEach(function (r) { var id = trimmed(r && r.id); if (id && (isStudent(r) || isParent(r))) who[id] = true; });
    return counted(invites, judgeTypes).filter(function (inv) { return who[trimmed(inv.credited_to_id)]; }).length;
  }

  return { build: build, forViewer: forViewer, mondayOf: mondayOf, totalAsks: totalAsks };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Board;
}
