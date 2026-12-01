/**
 * Club progress for members: student and family standings, club asks per week, and where invites stand.
 * Pure: works on rows already read from the sheet. Runs in Apps Script (global `Board`) and Node (require).
 *
 * Only active students count, and invites whose judge type doesn't count toward the goal (current parents) are left
 * out, as on the hub. Standings are kept two ways, by asks and by "said yes" (Owner's choice). Names are first name and
 * last initial; nothing about the people invited is returned.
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

  /** Ranks rows by key (highest first; ties share a place, then by name). */
  function rank(rows, key, other) {
    var sorted = rows.slice().sort(function (a, b) {
      return (b[key] - a[key]) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    });
    var place = 0, last = null;
    return sorted.map(function (r, i) {
      if (r[key] !== last) { place = i + 1; last = r[key]; }
      return { id: r.id, name: r.name, value: r[key], other: r[other], place: place };
    });
  }

  /**
   * Everything the screen shows, for everyone (the viewer's own places are added by `forViewer`).
   * opts: { invites, statuses, judgeTypes, roster, families, recruitingStart, today, timeZone }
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
      if (id) byId[id] = { id: id, name: trimmed(r.first_name) + ' ' + trimmed(r.last_initial) + '.', family: trimmed(r.family_id), asks: 0, yes: 0 };
    });
    var funnel = Object.create(null);
    STAGES.forEach(function (s) { funnel[s] = 0; });
    var perWeek = Object.create(null);
    var total = 0;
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
      var f = fams[p.family] = fams[p.family] || { id: p.family, name: famName[p.family], asks: 0, yes: 0 };
      f.asks += p.asks;
      f.yes += p.yes;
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
      funnel: STAGES.map(function (s) { return { stage: s, count: funnel[s] }; }),
      weeks: weeks,
      students: { by_asks: rank(people, 'asks', 'yes'), by_yes: rank(people, 'yes', 'asks') },
      families: { by_asks: rank(famList, 'asks', 'yes'), by_yes: rank(famList, 'yes', 'asks') }
    };
  }

  /** Trims a built board for one viewer: top 10 students and top 5 families, plus their own places below the cut. */
  function forViewer(board, mine, myFamily) {
    var cut = function (list, n, ids) {
      return { top: list.slice(0, n), you: list.slice(n).filter(function (r) { return ids.indexOf(r.id) >= 0; }) };
    };
    var fam = myFamily ? [myFamily] : [];
    return {
      total_asks: board.total_asks, funnel: board.funnel, weeks: board.weeks,
      students: { by_asks: cut(board.students.by_asks, 10, mine), by_yes: cut(board.students.by_yes, 10, mine) },
      families: { by_asks: cut(board.families.by_asks, 5, fam), by_yes: cut(board.families.by_yes, 5, fam) }
    };
  }

  return { STAGES: STAGES, build: build, forViewer: forViewer, mondayOf: mondayOf };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Board;
}
