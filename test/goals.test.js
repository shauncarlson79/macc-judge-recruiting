'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Goals = require('../src/shared/goals.js');

test('computeGoals: slots to judges to per-student goals', () => {
  const g = Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: 2.5, activeStudents: 40 });
  assert.equal(g.totalJudges, 152); // 380 / 2.5
  assert.equal(g.judgesPerStudent, 4); // ceil(3.8)
  assert.equal(g.asksPerStudent, 5); // ceil(4 * 1.25)
  assert.equal(g.noStudents, false);
});

test('computeGoals: rounds up partial judges', () => {
  const g = Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: 2.75, activeStudents: 33 });
  assert.equal(g.totalJudges, 139); // ceil(138.18)
  assert.equal(g.judgesPerStudent, 5); // ceil(4.21)
  assert.equal(g.asksPerStudent, 7); // ceil(6.25)
});

test('computeGoals: editable ask multiplier', () => {
  const g = Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: 2.5, activeStudents: 40, askMultiplier: 3 });
  assert.equal(g.asksPerStudent, 12);
});

test('computeGoals: admin overrides win', () => {
  const g = Goals.computeGoals({
    slotTarget: 380, avgSlotsPerJudge: 2.5, activeStudents: 40,
    judgesPerStudentOverride: 6, asksPerStudentOverride: 20,
  });
  assert.equal(g.judgesPerStudent, 6);
  assert.equal(g.asksPerStudent, 20);
});

test('computeGoals: no students yet gives zero per-student goals', () => {
  const g = Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: 2.5, activeStudents: 0 });
  assert.equal(g.totalJudges, 152);
  assert.equal(g.judgesPerStudent, 0);
  assert.equal(g.asksPerStudent, 0);
  assert.equal(g.noStudents, true);
});

test('computeGoals: rejects bad input', () => {
  assert.throws(() => Goals.computeGoals({ slotTarget: 0, avgSlotsPerJudge: 2, activeStudents: 1 }), RangeError);
  assert.throws(() => Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: '2', activeStudents: 1 }), TypeError);
  assert.throws(() => Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: 2, activeStudents: 1.5 }), RangeError);
  assert.throws(() => Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: 2, activeStudents: 1, askMultiplier: -1 }), RangeError);
  assert.throws(() => Goals.computeGoals({ slotTarget: 380, avgSlotsPerJudge: 2, activeStudents: 1, asksPerStudentOverride: 2.5 }), RangeError);
});

test('recommendSlotsPerJudge: NCFCA 3-8 judges per family midpoint', () => {
  const r = Goals.recommendSlotsPerJudge({ slotTarget: 380, families: 25 });
  assert.equal(r.recommended, 2.76); // 380 / (25 * 5.5)
  assert.deepEqual(r.range, { min: 1.9, max: 5.07 });
  assert.equal(r.reason, 'ncfca-midpoint');
});

test('recommendSlotsPerJudge: keeps the default between 1.5 and 3', () => {
  assert.equal(Goals.recommendSlotsPerJudge({ slotTarget: 380, families: 100 }).recommended, 1.5);
  assert.equal(Goals.recommendSlotsPerJudge({ slotTarget: 380, families: 10 }).recommended, 3);
});

test('recommendSlotsPerJudge: no families yet', () => {
  const r = Goals.recommendSlotsPerJudge({ slotTarget: 380, families: 0 });
  assert.equal(r.recommended, 3);
  assert.equal(r.range, null);
  assert.equal(r.reason, 'no-families');
});

test('milestoneTargets: 30% and 90% of the 356 need, sorted by date', () => {
  const m = Goals.milestoneTargets(356, [
    { date: '2027-01-25', pct: 0.9 },
    { date: '2026-12-25', pct: 0.3 },
  ]);
  assert.deepEqual(m, [
    { date: '2026-12-25', pct: 0.3, slots: 107 },
    { date: '2027-01-25', pct: 0.9, slots: 321 },
  ]);
  assert.throws(() => Goals.milestoneTargets(356, [{ date: '2026-12-25', pct: 1.2 }]), RangeError);
});

const plan = {
  start: '2026-11-15',
  finalDate: '2027-01-28',
  finalValue: 356,
  milestones: [{ date: '2026-12-25', pct: 0.3 }, { date: '2027-01-25', pct: 0.9 }],
};

test('paceOn: follows the milestones', () => {
  assert.equal(Goals.paceOn('2026-11-15', plan), 0);
  assert.equal(Goals.paceOn('2026-12-05', plan), 53.4); // halfway to Dec 25
  assert.ok(Math.abs(Goals.paceOn('2026-12-25', plan) - 106.8) < 1e-9);
  assert.ok(Math.abs(Goals.paceOn('2027-01-25', plan) - 320.4) < 1e-9);
  assert.equal(Goals.paceOn('2027-01-28', plan), 356);
});

test('paceOn: flat before the start and after the event', () => {
  assert.equal(Goals.paceOn('2026-11-01', plan), 0);
  assert.equal(Goals.paceOn('2027-02-10', plan), 356);
});

test('paceOn: rejects milestones that go backwards', () => {
  const bad = { ...plan, milestones: [{ date: '2026-12-25', pct: 0.9 }, { date: '2027-01-25', pct: 0.3 }] };
  assert.throws(() => Goals.paceOn('2026-12-01', bad), RangeError);
});

test('daysBetween: whole days, independent of daylight saving', () => {
  assert.equal(Goals.daysBetween('2026-11-15', '2027-01-28'), 74);
  assert.equal(Goals.daysBetween('2026-11-01', '2026-11-02'), 1); // DST ends Nov 1, 2026
  assert.equal(Goals.daysBetween('2027-01-28', '2026-11-15'), -74);
  assert.throws(() => Goals.daysBetween('2026-02-30', '2026-03-01'), RangeError);
  assert.throws(() => Goals.daysBetween('11/15/2026', '2026-12-01'), TypeError);
});

test('todayIn: uses the tournament time zone, not the device', () => {
  // 11:30 pm Nov 30 in Central time is already Dec 1 in UTC.
  assert.equal(Goals.todayIn('America/Chicago', new Date('2026-12-01T05:30:00Z')), '2026-11-30');
  assert.equal(Goals.todayIn('America/Chicago', new Date('2026-12-01T06:30:00Z')), '2026-12-01');
});

test('todayIn: a reused formatter keeps each time zone apart, and a bad zone still throws', () => {
  const at = new Date('2026-12-01T05:30:00Z');
  assert.equal(Goals.todayIn('America/Chicago', at), '2026-11-30');
  assert.equal(Goals.todayIn('UTC', at), '2026-12-01');
  assert.equal(Goals.todayIn('America/Chicago', at), '2026-11-30'); // the Chicago formatter wasn't replaced
  assert.equal(Goals.todayIn('', at), '2026-11-30'); // blank means the tournament zone
  assert.throws(() => Goals.todayIn('Not/AZone', at), RangeError);
  assert.throws(() => Goals.todayIn('Not/AZone', at), RangeError); // not cached as if it worked
});

// Review fixes (Gemini review on PR #2)
test('rounding: exact results are not pushed up by floating-point error', () => {
  const g = Goals.computeGoals({ slotTarget: 230, avgSlotsPerJudge: 2.3, activeStudents: 10 });
  assert.equal(g.totalJudges, 100); // 230 / 2.3 is 100.00000000000001 in floating point
  assert.equal(g.judgesPerStudent, 10);
  assert.equal(Goals.milestoneTargets(300, [{ date: '2026-12-25', pct: 0.14 }])[0].slots, 42);
});

test('recommendSlotsPerJudge: rejects bad clamp bounds', () => {
  assert.throws(() => Goals.recommendSlotsPerJudge({ slotTarget: 380, families: 25, clampMin: NaN }), TypeError);
  assert.throws(() => Goals.recommendSlotsPerJudge({ slotTarget: 380, families: 25, clampMin: 0, clampMax: 0 }), RangeError);
});

test('paceOn: rejects bad milestones', () => {
  const base = { start: '2026-11-15', finalDate: '2027-01-28', finalValue: 356 };
  const bad = (milestones) => () => Goals.paceOn('2026-12-10', { ...base, milestones });
  assert.throws(bad([{ date: '2026-12-25' }]), TypeError); // missing pct
  assert.throws(bad([{ date: '2026-12-25', pct: '30%' }]), TypeError);
  assert.throws(bad([{ date: '2026-12-25', pct: 1.2 }]), RangeError);
  assert.throws(bad([{ date: '2027-01-28', pct: 0.5 }]), RangeError); // on the event day
  assert.throws(bad([{ date: '2027-02-10', pct: 0.95 }]), RangeError); // after the event
  assert.throws(bad([{ date: '2026-11-15', pct: 0.1 }]), RangeError); // on the start day
  assert.throws(bad([{ date: '2026-12-25', pct: 0.3 }, { date: '2026-12-25', pct: 0.5 }]), RangeError); // same day twice
  assert.throws(() => Goals.paceOn('2026-12-10', { ...base, finalDate: '2026-11-15', milestones: [] }), RangeError);
});
