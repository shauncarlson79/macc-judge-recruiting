/**
 * Club progress for members: student and family standings, club asks per week, and where invites stand.
 * Pure: works on rows already read from the sheet. Runs in Apps Script (global `Board`) and Node (require).
 *
 * Only active students count, and invites whose judge type doesn't count toward the goal (current parents) are left
 * out, as on the hub. Standings are kept by asks, by "said yes" (Owner's choice), and by slots: judge slots filled by
 * NCFCA sign-ups matched to a student's invites (after an import; `slots_ready` says whether there has been one). Names
 * are first name and last initial; nothing about the people invited or signed up is returned, only counts.
 *
 * `recent` holds the same student and family standings by asks and by "said yes" for the last 7 days only: invites
 * logged today or in the 6 days before (tournament time zone), with "said yes" by their status now (the sheet keeps no
 * date for a status change). Slots stay season-only.
 */
var Board = (function () {
  'use strict';

  // Looked up when used, not when this file loads: Apps Script loads files alphabetically, so shared/board.js runs
  // before shared/goals.js (scripts/deploy.mjs; the test loader uses the same order).
  function acc() { return typeof Access !== 'undefined' ? Access : require('./access.js'); }
  function goals() { return typeof Goals !== 'undefined' ? Goals : require('./goals.js'); }
  var STAGES = ['asked', 'interested', 'said_yes', 'registered', 'declined'];
  var YES = ['said_yes', 'registered'];
  var MAX_WEEKS = 60;
  var RECENT_DAYS = 7;

  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  function isStudent(r) { return acc().isValidMember(r) && trimmed(r.is_student).toUpperCase() === 'TRUE'; }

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

  /** Ranks rows by key (highest first; ties share a place, ordered by the other number, slots, asks, then name). */
  function rank(rows, key, other) {
    var sorted = rows.slice().sort(function (a, b) {
      // Within a tie, the other number decides the order (not the place), so people with no activity never push
      // active ones out of a top-N cut.
      return (b[key] - a[key]) || (b[other] - a[other]) || ((b.slots || 0) - (a.slots || 0)) || ((b.asks || 0) - (a.asks || 0)) ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    });
    var place = 0, last = null;
    return sorted.map(function (r, i) {
      if (r[key] !== last) { place = i + 1; last = r[key]; }
      return { id: r.id, name: r.name, value: r[key], other: r[other], asks: r.asks, slots: r.slots, place: place };
    });
  }

  /** Last-7-days standings: the same ranking, on the recent counts only (slots stay season-only). */
  function recentLists(rows) {
    var recent = rows.map(function (r) { return { id: r.id, name: r.name, asks: r.r_asks, yes: r.r_yes, slots: 0 }; });
    return { by_asks: rank(recent, 'asks', 'yes'), by_yes: rank(recent, 'yes', 'asks') };
  }

  /**
   * Everything the screen shows, for everyone (the viewer's own places are added by `forViewer`).
   * opts: { invites, statuses, judgeTypes, roster, families, registered, matches, recruitingStart, today, timeZone }
   */
  function build(opts) {
    // Blank or space-only ids are skipped everywhere, so stray rows never get lumped together under ''.
    var stageOf = Object.create(null);
    // Only known stages; a mistyped one falls back to Asked, so every counted invite lands in the funnel.
    (opts.statuses || []).forEach(function (s) {
      var id = trimmed(s && s.id), st = trimmed(s && s.stage);
      if (id && STAGES.indexOf(st) >= 0) stageOf[id] = st;
    });
    var students = (opts.roster || []).filter(isStudent);
    var byId = Object.create(null);
    students.forEach(function (r) {
      var id = trimmed(r.id);
      if (id) byId[id] = { id: id, name: trimmed(r.first_name) + ' ' + trimmed(r.last_initial) + '.', family: trimmed(r.family_id), asks: 0, yes: 0, slots: 0, r_asks: 0, r_yes: 0 };
    });
    var funnel = Object.create(null);
    STAGES.forEach(function (s) { funnel[s] = 0; });
    var perWeek = Object.create(null);
    var total = 0;
    var today = /^\d{4}-\d{2}-\d{2}$/.test(trimmed(opts.today)) && realDay(trimmed(opts.today)) ? trimmed(opts.today) : '';
    var since = today ? addDays(today, 1 - RECENT_DAYS) : '';
    counted(opts.invites, opts.judgeTypes).forEach(function (inv) {
      var who = byId[trimmed(inv.credited_to_id)];
      if (!who) return; // credited to someone no longer an active student
      var stage = stageOf[trimmed(inv.status_id)] || 'asked';
      total++;
      who.asks++;
      if (YES.indexOf(stage) >= 0) who.yes++;
      if (funnel[stage] !== undefined) funnel[stage]++;
      var day = dayOf(inv.created_at, opts.timeZone);
      if (day) { var wk = mondayOf(day); perWeek[wk] = (perWeek[wk] || 0) + 1; }
      if (day && since && day >= since && day <= today) {
        who.r_asks++;
        if (YES.indexOf(stage) >= 0) who.r_yes++;
      }
    });
    // Slots: each signed-up judge's slots count once, by the first match for them: an active student's row, or for a
    // parent, their family's total only. A judge removed from the list (active FALSE) counts for no one.
    var slotsOf = Object.create(null), registered = false, totalSlots = 0, done = Object.create(null);
    (opts.registered || []).forEach(function (r) {
      var id = trimmed(r && r.id), n = Number(trimmed(r && r.slots));
      if (!id || trimmed(r.active).toUpperCase() === 'FALSE') return;
      registered = true;
      if (isFinite(n) && n > 0) slotsOf[id] = Math.floor(n);
    });
    var parentFam = Object.create(null), famExtra = Object.create(null);
    (opts.roster || []).forEach(function (r) {
      if (r && r.role === 'parent' && acc().isValidMember(r) && trimmed(r.family_id)) parentFam[trimmed(r.id)] = trimmed(r.family_id);
    });
    (opts.matches || []).forEach(function (m) {
      var rid = trimmed(m && m.registered_judge_id), cid = trimmed(m && m.credited_to_id);
      if (!rid || done[rid] || !slotsOf[rid] || !(byId[cid] || parentFam[cid])) return;
      done[rid] = true;
      if (byId[cid]) byId[cid].slots += slotsOf[rid];
      else famExtra[parentFam[cid]] = (famExtra[parentFam[cid]] || 0) + slotsOf[rid];
      totalSlots += slotsOf[rid];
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
      var f = fams[p.family] = fams[p.family] || { id: p.family, name: famName[p.family], asks: 0, yes: 0, slots: 0, r_asks: 0, r_yes: 0 };
      f.asks += p.asks;
      f.yes += p.yes;
      f.slots += p.slots;
      f.r_asks += p.r_asks;
      f.r_yes += p.r_yes;
    });
    Object.keys(famExtra).forEach(function (id) {
      if (!famName[id]) return;
      var f = fams[id] = fams[id] || { id: id, name: famName[id], asks: 0, yes: 0, slots: 0, r_asks: 0, r_yes: 0 };
      f.slots += famExtra[id];
    });
    var famList = Object.keys(fams).map(function (k) { return fams[k]; });
    var weeks = [];
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed(opts.recruitingStart)) && /^\d{4}-\d{2}-\d{2}$/.test(trimmed(opts.today))) {
      for (var w = mondayOf(opts.recruitingStart), last = mondayOf(opts.today); w <= last && weeks.length < MAX_WEEKS; w = addDays(w, 7)) {
        weeks.push({ start: w, asks: perWeek[w] || 0 });
      }
    }
    return {
      total_asks: total,
      total_slots: totalSlots,
      slots_ready: registered,
      // Active students with no asks and no slots yet: shown on the big screen as one number, never by name.
      students_waiting: people.filter(function (p) { return !p.asks && !p.slots; }).length,
      funnel: STAGES.map(function (s) { return { stage: s, count: funnel[s] }; }),
      weeks: weeks,
      students: { by_asks: rank(people, 'asks', 'yes'), by_yes: rank(people, 'yes', 'asks'), by_slots: rank(people, 'slots', 'asks') },
      families: { by_asks: rank(famList, 'asks', 'yes'), by_yes: rank(famList, 'yes', 'asks'), by_slots: rank(famList, 'slots', 'asks') },
      recent: { since: since, students: recentLists(people), families: recentLists(famList) }
    };
  }

  /**
   * Trims a built board for one viewer: top 10 students and top 5 families, plus their own places below the cut (season
   * and last 7 days alike).
   * everyone: the whole student list (the admins' competition leaderboard); families stay at the top 5.
   */
  function recentFor(recent, n, mine, fam, cut) {
    var r = recent || {}, st = r.students || {}, fa = r.families || {};
    return {
      since: r.since || '',
      students: { by_asks: cut(st.by_asks, n, mine), by_yes: cut(st.by_yes, n, mine) },
      families: { by_asks: cut(fa.by_asks, 5, fam), by_yes: cut(fa.by_yes, 5, fam) }
    };
  }

  function forViewer(board, mine, myFamily, everyone) {
    var cut = function (list, n, ids) {
      list = list || [];
      return { top: list.slice(0, n), you: list.slice(n).filter(function (r) { return ids.indexOf(r.id) >= 0; }) };
    };
    var fam = myFamily ? [myFamily] : [], n = everyone ? Infinity : 10;
    var lists = function (from, size, ids) {
      return { by_asks: cut(from.by_asks, size, ids), by_yes: cut(from.by_yes, size, ids), by_slots: cut(from.by_slots, size, ids) };
    };
    return {
      total_asks: board.total_asks, total_slots: board.total_slots || 0, slots_ready: Boolean(board.slots_ready),
      students_waiting: board.students_waiting || 0,
      funnel: board.funnel, weeks: board.weeks,
      students: lists(board.students, n, mine), families: lists(board.families, 5, fam),
      recent: recentFor(board.recent, n, mine, fam, cut)
    };
  }

  return { STAGES: STAGES, build: build, forViewer: forViewer, mondayOf: mondayOf };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Board;
}
