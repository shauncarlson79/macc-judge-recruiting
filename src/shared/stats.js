/**
 * Public progress numbers for the club: slots filled toward the need, milestones, countdown, and the burn-up chart
 * series. Pure: it takes rows already read from the sheet and returns totals and dates only, never names.
 *
 * Bad rows (a typo in the sheet) are skipped rather than breaking the public page.
 */
var Stats = (function () {
  'use strict';

  var G = typeof Goals !== 'undefined' ? Goals : require('./goals.js');
  var MAX_COUNT = 100000;

  function realDate(s) {
    if (typeof s !== 'string') return false;
    try { G.daysBetween(s, s); return true; } catch (e) { return false; }
  }

  /** A whole number from 0 to 100000 (number or digit text), or null. */
  function count(v) {
    if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= MAX_COUNT ? v : null;
    var s = String(v == null ? '' : v).trim();
    if (!/^\d{1,6}$/.test(s)) return null;
    var n = Number(s);
    return n <= MAX_COUNT ? n : null;
  }

  /** One point per day, oldest first. A later row for the same day replaces an earlier one. */
  function series(snapshots, start, last) {
    var byDate = {};
    (snapshots || []).forEach(function (r) {
      var date = r && String(r.date || '').trim();
      var slots = count(r && r.slots_filled);
      if (!realDate(date) || slots === null || date < start || date > last) return;
      var judges = count(r.judges);
      byDate[date] = { date: date, slots: slots, judges: String(r.judges == null ? '' : r.judges).trim() === '' ? null : judges };
    });
    return Object.keys(byDate).sort().map(function (d) { return byDate[d]; });
  }

  /** Active milestones that can be drawn: real date strictly inside the chart, pct in (0, 1], rising over time. */
  function cleanMilestones(rows, need, start, end) {
    var list = [];
    (rows || []).forEach(function (r) {
      if (!r || String(r.active).toUpperCase() !== 'TRUE') return;
      var date = String(r.date || '').trim();
      var pct = Number(r.pct);
      if (!realDate(date) || !(pct > 0 && pct <= 1) || date <= start || date >= end) return;
      list.push({ date: date, pct: pct, label: String(r.label || ''), slots: G.milestoneTargets(need, [{ date: date, pct: pct }])[0].slots });
    });
    list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var kept = [];
    list.forEach(function (m) {
      var prev = kept[kept.length - 1]; // compare with the last one kept, not a row that was dropped
      if (!prev || (m.date !== prev.date && m.pct > prev.pct)) kept.push(m);
    });
    return kept;
  }

  function valueOn(points, date) {
    var v = 0;
    for (var i = 0; i < points.length && points[i].date <= date; i++) v = points[i].slots;
    return v;
  }

  /**
   * input: { config: Db.config().values, milestones: rows, snapshots: rows, today: 'YYYY-MM-DD' }
   */
  function build(input) {
    var c = input.config;
    var today = input.today;
    var start = c.recruiting_start;
    var end = c.tournament_start;
    var need = c.slot_need;
    var last = today < c.tournament_end ? today : c.tournament_end;
    var points = series(input.snapshots, start, last);
    var latest = points.length ? points[points.length - 1] : null;
    var slots = latest ? latest.slots : 0;
    var lastJudges = null;
    points.forEach(function (p) { if (p.judges !== null) lastJudges = p.judges; });

    var milestones = start < end ? cleanMilestones(input.milestones, need, start, end) : [];
    var pacePoints = [];
    var paceToday = null;
    if (start < end) {
      var plan = { start: start, finalDate: end, finalValue: need, milestones: milestones };
      pacePoints = [{ date: start, slots: 0 }].concat(milestones.map(function (m) { return { date: m.date, slots: need * m.pct }; }))
        .concat([{ date: end, slots: need }]);
      paceToday = Math.round(G.paceOn(today, plan));
    }

    return {
      tournament: { name: c.tournament_name, start: c.tournament_start, end: c.tournament_end, venue: c.venue },
      signupUrl: c.judge_signup_url,
      contactEmail: c.contact_email,
      need: need,
      target: c.slot_target,
      slots: slots,
      judges: lastJudges,
      updated: latest ? latest.date : null,
      today: today,
      daysLeft: Math.max(0, G.daysBetween(today, end)),
      phase: today < end ? 'before' : today <= c.tournament_end ? 'during' : 'after',
      pace: paceToday,
      milestones: milestones.map(function (m) {
        var status;
        if (m.date >= today) status = slots >= m.slots ? 'met' : 'upcoming';
        else status = valueOn(points, m.date) >= m.slots ? 'met' : 'missed';
        return { date: m.date, pct: m.pct, label: m.label, slots: m.slots, status: status };
      }),
      // The chart runs to the first tournament day; later counts still count in slots and updated above.
      chart: {
        start: start,
        end: end,
        points: points.filter(function (p) { return p.date <= end; }).map(function (p) { return { date: p.date, slots: p.slots }; }),
        pace: pacePoints
      }
    };
  }

  return { build: build, count: count, realDate: realDate };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Stats;
}
