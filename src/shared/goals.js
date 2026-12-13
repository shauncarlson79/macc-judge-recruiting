/**
 * Goals and pace math for the judge recruiting hub.
 *
 * Runs unchanged in Google Apps Script (as the global `Goals`) and in Node
 * (via require) so it can be unit-tested locally. Pure functions only: no
 * Sheets access, no network, no personal data.
 *
 * Dates are plain 'YYYY-MM-DD' strings in the tournament time zone
 * (America/Chicago). Day math uses Date.UTC on the date parts, so results do
 * not depend on the device's time zone.
 */
var Goals = (function () {
  'use strict';

  var DAY_MS = 86400000;
  var DEFAULT_TZ = 'America/Chicago';

  function assertFinite(value, name) {
    if (typeof value !== 'number' || !isFinite(value)) {
      throw new TypeError(name + ' must be a finite number');
    }
  }

  function assertPositive(value, name) {
    assertFinite(value, name);
    if (value <= 0) throw new RangeError(name + ' must be greater than 0');
  }

  function assertNonNegativeInt(value, name) {
    assertFinite(value, name);
    if (value < 0 || Math.floor(value) !== value) {
      throw new RangeError(name + ' must be a whole number of 0 or more');
    }
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round2(value) {
    return Math.round(value * 100) / 100;
  }

  // Round up, ignoring floating-point noise: 230 / 2.3 is 100.00000000000001 and must stay 100.
  function ceilExact(value) {
    return Math.max(0, Math.ceil(value - 1e-9)); // max(0, ...) also turns -0 into 0
  }

  function assertPct(value) {
    assertPositive(value, 'pct');
    if (value > 1) throw new RangeError('pct must be 1 or less');
  }

  /**
   * Recommended average slots per judge, from NCFCA's guideline of 3 to 8
   * judges per family. Uses the midpoint (5.5) and keeps the result inside
   * [clampMin, clampMax].
   */
  function recommendSlotsPerJudge(opts) {
    var o = opts || {};
    var slotTarget = o.slotTarget;
    var families = o.families;
    var low = o.judgesPerFamilyLow === undefined ? 3 : o.judgesPerFamilyLow;
    var high = o.judgesPerFamilyHigh === undefined ? 8 : o.judgesPerFamilyHigh;
    var clampMin = o.clampMin === undefined ? 1.5 : o.clampMin;
    var clampMax = o.clampMax === undefined ? 3 : o.clampMax;
    assertPositive(slotTarget, 'slotTarget');
    assertPositive(low, 'judgesPerFamilyLow');
    assertPositive(high, 'judgesPerFamilyHigh');
    assertPositive(clampMin, 'clampMin');
    assertPositive(clampMax, 'clampMax');
    if (low > high) throw new RangeError('judgesPerFamilyLow must not exceed judgesPerFamilyHigh');
    if (clampMin > clampMax) throw new RangeError('clampMin must not exceed clampMax');
    assertNonNegativeInt(families, 'families');
    if (families === 0) {
      return { recommended: clampMax, range: null, reason: 'no-families' };
    }
    var mid = (low + high) / 2;
    return {
      recommended: round2(clamp(slotTarget / (families * mid), clampMin, clampMax)),
      range: {
        // More judges per family means fewer slots needed from each judge.
        min: round2(slotTarget / (families * high)),
        max: round2(slotTarget / (families * low))
      },
      reason: 'ncfca-midpoint'
    };
  }

  /**
   * Club and per-student goals.
   *   totalJudges      = ceil(slotTarget / avgSlotsPerJudge)
   *   judgesPerStudent = ceil(totalJudges / activeStudents)   (0 when no students)
   *   asksPerStudent   = ceil(judgesPerStudent * askMultiplier)
   * Optional overrides replace the computed per-student values.
   */
  function computeGoals(opts) {
    var o = opts || {};
    var askMultiplier = o.askMultiplier === undefined ? 1.25 : o.askMultiplier;
    assertPositive(o.slotTarget, 'slotTarget');
    assertPositive(o.avgSlotsPerJudge, 'avgSlotsPerJudge');
    assertNonNegativeInt(o.activeStudents, 'activeStudents');
    assertPositive(askMultiplier, 'askMultiplier');

    var totalJudges = ceilExact(o.slotTarget / o.avgSlotsPerJudge);
    var judgesPerStudent = o.activeStudents === 0 ? 0 : ceilExact(totalJudges / o.activeStudents);
    if (o.judgesPerStudentOverride !== undefined && o.judgesPerStudentOverride !== null) {
      assertNonNegativeInt(o.judgesPerStudentOverride, 'judgesPerStudentOverride');
      judgesPerStudent = o.judgesPerStudentOverride;
    }
    var asksPerStudent = ceilExact(judgesPerStudent * askMultiplier);
    if (o.asksPerStudentOverride !== undefined && o.asksPerStudentOverride !== null) {
      assertNonNegativeInt(o.asksPerStudentOverride, 'asksPerStudentOverride');
      asksPerStudent = o.asksPerStudentOverride;
    }
    return {
      totalJudges: totalJudges,
      judgesPerStudent: judgesPerStudent,
      asksPerStudent: asksPerStudent,
      noStudents: o.activeStudents === 0
    };
  }

  function parseDate(str) {
    if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      throw new TypeError('date must be a YYYY-MM-DD string');
    }
    var parts = str.split('-');
    var y = Number(parts[0]);
    var m = Number(parts[1]);
    var d = Number(parts[2]);
    var ms = Date.UTC(y, m - 1, d);
    var check = new Date(ms);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
      throw new RangeError('not a real calendar date: ' + str);
    }
    return ms;
  }

  /** Whole days from `from` to `to` (both 'YYYY-MM-DD'); negative if `to` is earlier. */
  function daysBetween(from, to) {
    return Math.round((parseDate(to) - parseDate(from)) / DAY_MS);
  }

  /** Today's date in the tournament time zone as 'YYYY-MM-DD'. */
  // One formatter per time zone: building a new Intl.DateTimeFormat for every invite was most of the cost of a board
  // or hub rebuild (about 30 times slower than reusing one).
  var formatters = Object.create(null);
  function todayIn(timeZone, now) {
    var when = Object.prototype.toString.call(now) === '[object Date]' ? now : new Date(); // works across realms
    var tz = timeZone || DEFAULT_TZ;
    var fmt = formatters[tz];
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
      formatters[tz] = fmt; // only after it was built: a bad time zone throws every time, as before
    }
    var parts = fmt.formatToParts(when);
    var get = function (type) {
      for (var i = 0; i < parts.length; i++) if (parts[i].type === type) return parts[i].value;
      return '';
    };
    return get('year') + '-' + get('month') + '-' + get('day');
  }

  /**
   * Milestone slot targets. Each milestone is { date, pct } with pct in (0, 1].
   * Returns them sorted by date with slots = ceil(need * pct).
   */
  function milestoneTargets(need, milestones) {
    assertPositive(need, 'need');
    if (!Array.isArray(milestones)) throw new TypeError('milestones must be an array');
    return milestones.map(function (m) {
      parseDate(m.date);
      assertPct(m.pct);
      return { date: m.date, pct: m.pct, slots: ceilExact(need * m.pct) };
    }).sort(function (a, b) { return parseDate(a.date) - parseDate(b.date); });
  }

  /**
   * Pace line for a burn-up chart: straight segments from (start, 0) through
   * each milestone to (finalDate, finalValue). Returns the target value on
   * `date` (flat before start and after finalDate).
   */
  function paceOn(date, plan) {
    var p = plan || {};
    assertPositive(p.finalValue, 'finalValue');
    var finalDay = daysBetween(p.start, p.finalDate);
    if (finalDay <= 0) throw new RangeError('finalDate must be after start');
    var points = [[0, 0]];
    (p.milestones || []).forEach(function (m) {
      assertPct(m.pct);
      var day = daysBetween(p.start, m.date);
      if (day <= 0 || day >= finalDay) {
        throw new RangeError('milestone dates must fall after start and before finalDate');
      }
      points.push([day, p.finalValue * m.pct]);
    });
    points.sort(function (a, b) { return a[0] - b[0]; });
    points.push([finalDay, p.finalValue]);
    for (var k = 1; k < points.length; k++) {
      if (points[k][0] <= points[k - 1][0] || points[k][1] < points[k - 1][1]) {
        throw new RangeError('milestones must be on different days and increase over time');
      }
    }
    var x = daysBetween(p.start, date);
    if (x <= points[0][0]) return points[0][1];
    for (var i = 1; i < points.length; i++) {
      var x0 = points[i - 1][0], y0 = points[i - 1][1], x1 = points[i][0], y1 = points[i][1];
      if (x <= x1) return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
    return points[points.length - 1][1];
  }

  return {
    recommendSlotsPerJudge: recommendSlotsPerJudge,
    computeGoals: computeGoals,
    milestoneTargets: milestoneTargets,
    paceOn: paceOn,
    daysBetween: daysBetween,
    todayIn: todayIn,
    DEFAULT_TZ: DEFAULT_TZ
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Goals;
}
