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

  /**
   * Issue 66: slots filled over time from the Registered judges list. Each active judge counts from their date
   * registered (first_seen_date); a blank, bad, or earlier date counts from the recruiting start, and a later one than
   * `last` from `last`. Removed judges count for no one; 0-slot judges add a judge but no slots.
   * One point per day the total changed, plus helper points (step: true) so the area steps up on those days and runs
   * to `last`: the day before each change at the old total, the recruiting start at 0, and `last` at today's total.
   * Returns [] when the list has no active judge (the Snapshots series is used then).
   */
  function judgeSeries(rows, start, last) {
    var byDay = Object.create(null);
    var any = false;
    (rows || []).forEach(function (r) {
      if (!r || !String(r.id == null ? '' : r.id).trim() || String(r.active == null ? '' : r.active).trim().toUpperCase() === 'FALSE') return;
      any = true;
      var d = String(r.first_seen_date == null ? '' : r.first_seen_date).trim();
      if (!realDate(d) || d < start) d = start;
      if (d > last) d = last;
      var n = Number(String(r.slots == null ? '' : r.slots).trim());
      var b = byDay[d] = byDay[d] || { slots: 0, judges: 0 };
      b.judges++;
      if (isFinite(n) && n > 0) b.slots += Math.floor(n);
    });
    if (!any) return [];
    var out = [], slots = 0, judges = 0;
    Object.keys(byDay).sort().forEach(function (d) {
      var prev = out.length ? out[out.length - 1].date : null;
      if (!prev && d > start) out.push({ date: start, slots: 0, judges: 0, step: true });
      var before = addDay(d, -1);
      if (d > start && (out.length ? out[out.length - 1].date : start) < before) out.push({ date: before, slots: slots, judges: judges, step: true });
      slots += byDay[d].slots;
      judges += byDay[d].judges;
      out.push({ date: d, slots: slots, judges: judges });
    });
    if (out[out.length - 1].date < last) out.push({ date: last, slots: slots, judges: judges, step: true });
    return out;
  }

  function addDay(d, n) {
    var t = new Date(d + 'T00:00:00Z');
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
  }

  /**
   * Points up to the first tournament day. For the judges curve, once today is past that day the area still runs to
   * it at the latest total (a helper point), rather than stopping at the last registration.
   */
  function chartPoints(points, end, fromJudges) {
    // The judges count rides along where it's known, for the judges sparkline (Owner, Dec 19 2026).
    var kept = points.filter(function (p) { return p.date <= end; }).map(function (p) {
      var k = { date: p.date, slots: p.slots };
      if (typeof p.judges === 'number') k.judges = p.judges;
      if (p.step) k.step = true;
      return k;
    });
    var lastKept = kept[kept.length - 1];
    if (fromJudges && lastKept && lastKept.date < end && points[points.length - 1].date > end) {
      var tail = { date: end, slots: lastKept.slots, step: true };
      if (typeof lastKept.judges === 'number') tail = { date: end, slots: lastKept.slots, judges: lastKept.judges, step: true };
      kept.push(tail);
    }
    return kept;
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
   * input: { config: Db.config().values, milestones: rows, snapshots: rows, judges: RegisteredJudges rows (optional),
   * today: 'YYYY-MM-DD' }. With any active judge, the numbers and chart come from the judges list (issue 66);
   * otherwise from the daily Snapshots.
   */
  function build(input) {
    var c = input.config;
    var today = input.today;
    var start = c.recruiting_start;
    var end = c.tournament_start;
    var need = c.slot_need;
    var last = today < c.tournament_end ? today : c.tournament_end;
    var fromJudges = start <= last ? judgeSeries(input.judges, start, last) : [];
    var points = fromJudges.length ? fromJudges : series(input.snapshots, start, last);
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
      club: { shortName: c.club_short_name || '', fullName: c.club_full_name || '' },
      lead: { name: c.lead_name || '', phone: c.lead_phone || '', email: c.contact_email || '' },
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
        // step: a helper point that shapes the area; the table lists only the days the total changed.
        points: chartPoints(points, end, fromJudges.length > 0),
        pace: pacePoints
      }
    };
  }

  return { build: build, count: count, realDate: realDate };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Stats;
}
