'use strict';
// Tests for public progress (src/shared/stats.js) and the admin's daily slot count (src/server/stats.js).
// All people and addresses are made up (example.com).
const test = require('node:test');
const assert = require('node:assert/strict');
const Stats = require('../src/shared/stats.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));

const CONFIG = {
  tournament_name: 'Lakeside Qualifier', tournament_start: '2027-01-28', tournament_end: '2027-01-30',
  venue: 'Community Hall', slot_need: 356, slot_target: 380, recruiting_start: '2026-11-01',
  judge_signup_url: 'https://example.com/signup', contact_email: 'club@example.com',
};
const MILESTONES = [
  { id: 'ms-90', date: '2027-01-25', pct: '0.9', label: '90% by tournament week', active: 'TRUE' },
  { id: 'ms-30', date: '2026-12-25', pct: '0.3', label: '30% by Christmas', active: 'TRUE' },
];
const build = (snapshots, today, extra = {}) => Stats.build({ config: CONFIG, milestones: MILESTONES, snapshots, today, ...extra });

test('Stats: before any count, shows 0 with the pace line and upcoming milestones', () => {
  const s = build([], '2026-11-30');
  assert.equal(s.slots, 0);
  assert.equal(s.updated, null);
  assert.equal(s.judges, null);
  assert.equal(s.daysLeft, 59);
  assert.equal(s.phase, 'before');
  assert.deepEqual(s.milestones.map((m) => [m.date, m.slots, m.status]), [['2026-12-25', 107, 'upcoming'], ['2027-01-25', 321, 'upcoming']]);
  assert.deepEqual(s.chart.pace.map((p) => p.date), ['2026-11-01', '2026-12-25', '2027-01-25', '2027-01-28']);
  assert.equal(s.chart.pace[3].slots, 356);
  assert.equal(s.pace, Math.round(356 * 0.3 * 29 / 54)); // 29 of 54 days to the first milestone
});

test('Stats: sorts days, keeps the last row for a day, and skips bad or out-of-range rows', () => {
  const s = build([
    { date: '2026-11-20', slots_filled: '40', judges: '15' },
    { date: '2026-11-10', slots_filled: '12', judges: '' },
    { date: '2026-11-20', slots_filled: '44', judges: '' },
    { date: '2026-11-21', slots_filled: '-3' },
    { date: '2026-11-22', slots_filled: '2.5' },
    { date: '2026-02-30', slots_filled: '9' },
    { date: 'soon', slots_filled: '9' },
    { date: '2026-10-31', slots_filled: '9' },
    { date: '2026-12-01', slots_filled: '99' },
  ], '2026-11-30');
  assert.deepEqual(plain(s.chart.points), [{ date: '2026-11-10', slots: 12 }, { date: '2026-11-20', slots: 44 }]);
  assert.equal(s.slots, 44);
  assert.equal(s.updated, '2026-11-20');
  assert.equal(s.judges, null); // the replacing row left judges blank
});

test('Stats: judges shows the latest number entered', () => {
  const s = build([{ date: '2026-11-10', slots_filled: '12', judges: '5' }, { date: '2026-11-11', slots_filled: '14', judges: '' }], '2026-11-30');
  assert.equal(s.judges, 5);
});

test('Stats: milestones are met on time, missed, or met early', () => {
  const late = build([{ date: '2026-12-20', slots_filled: '100' }, { date: '2026-12-28', slots_filled: '120' }], '2027-01-02');
  assert.equal(late.milestones[0].status, 'missed'); // 100 on Dec 25 < 107, even though 120 now
  const onTime = build([{ date: '2026-12-24', slots_filled: '110' }], '2027-01-02');
  assert.equal(onTime.milestones[0].status, 'met');
  const early = build([{ date: '2026-12-01', slots_filled: '330' }], '2026-12-02');
  assert.deepEqual(early.milestones.map((m) => m.status), ['met', 'met']);
});

test('Stats: after the tournament there are 0 days left and later rows are ignored', () => {
  const s = build([{ date: '2027-01-29', slots_filled: '360' }, { date: '2027-02-05', slots_filled: '1' }], '2027-02-10');
  assert.equal(s.daysLeft, 0);
  assert.equal(s.phase, 'after');
  assert.equal(s.slots, 360);
  assert.equal(build([], '2027-01-29').phase, 'during');
});

test('Stats: unusable milestones are dropped instead of breaking the page', () => {
  const s = build([], '2026-11-30', {
    milestones: [
      { date: '2026-12-25', pct: '0.3', label: 'ok', active: 'TRUE' },
      { date: '2026-12-26', pct: '0.2', label: 'falls back', active: 'TRUE' },
      { date: '2027-03-01', pct: '0.5', label: 'after the tournament', active: 'TRUE' },
      { date: '2026-12-10', pct: '2', label: 'bad pct', active: 'TRUE' },
      { date: '2026-12-11', pct: '0.1', label: 'inactive', active: 'FALSE' },
    ],
  });
  assert.deepEqual(s.milestones.map((m) => m.label), ['ok']);
});

test('Stats: output holds totals and dates only', () => {
  const s = build([{ date: '2026-11-10', slots_filled: '12', judges: '3', source: 'manual', note: 'Pat E. pat@example.com' }], '2026-11-30');
  const text = JSON.stringify(s);
  assert.doesNotMatch(text, /pat@example|Pat E/);
});

// Server: publicStats, run against the in-memory fake.
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', last_name: 'Evans', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
];

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0); // Nov 30, noon Central time
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}

test('publicStats: works with no sign-in and returns no roster details', () => {
  const env = setupEnv();
  const s = plain(env.context.publicStats());
  assert.equal(s.ok, true);
  assert.equal(s.need, 356);
  assert.equal(s.target, 380);
  assert.equal(s.slots, 0);
  assert.equal(s.today, '2026-11-30');
  assert.doesNotMatch(JSON.stringify(s), /admin@example|parent@example|Alex|r-admin|Pat|Evans|last_name/);
});

test('publicStats: serves the cached copy for 5 minutes', () => {
  const env = setupEnv();
  env.context.publicStats();
  env.context.Db.append('Snapshots', { date: '2026-11-29', slots_filled: '9', judges: '', asks: '', source: 'manual' });
  assert.equal(env.context.publicStats().slots, 0);
  env.cache.delete(env.context.StatsApi.CACHE_KEY);
  assert.equal(env.context.publicStats().slots, 9);
});

// Review fixes (Gemini review on PR #8)
test('Stats: a dropped milestone cannot let a lower one through (no crash)', () => {
  const s = build([], '2026-11-30', {
    milestones: [
      { date: '2026-12-01', pct: '0.5', label: 'a', active: 'TRUE' },
      { date: '2026-12-10', pct: '0.2', label: 'b', active: 'TRUE' },
      { date: '2026-12-20', pct: '0.3', label: 'c', active: 'TRUE' },
      { date: '2027-01-10', pct: '0.9', label: 'd', active: 'TRUE' },
    ],
  });
  assert.deepEqual(s.milestones.map((m) => m.label), ['a', 'd']);
  assert.equal(typeof s.pace, 'number');
});

test('Stats: tournament-day counts update the headline but stay inside the chart', () => {
  const s = build([{ date: '2027-01-27', slots_filled: '350' }, { date: '2027-01-29', slots_filled: '360' }], '2027-01-29');
  assert.equal(s.slots, 360);
  assert.equal(s.updated, '2027-01-29');
  assert.deepEqual(plain(s.chart.points), [{ date: '2027-01-27', slots: 350 }]);
  assert.ok(s.chart.points.every((p) => p.date <= s.chart.end));
});

test('Db.update: changes only the first match unless asked for all', () => {
  const env = setupEnv();
  const { Db } = env.context;
  Db.append('Snapshots', { date: '2026-11-20', slots_filled: '1', judges: '', asks: '', source: 'manual' });
  Db.append('Snapshots', { date: '2026-11-20', slots_filled: '2', judges: '', asks: '', source: 'manual' });
  assert.equal(Db.update('Snapshots', 'date', '2026-11-20', { slots_filled: '7' }), true);
  assert.deepEqual(Db.readTable('Snapshots').map((r) => r.slots_filled), ['7', '2']);
  assert.equal(Db.update('Snapshots', 'date', '2026-11-20', { slots_filled: '9' }, { all: true }), true);
  assert.deepEqual(Db.readTable('Snapshots').map((r) => r.slots_filled), ['9', '9']);
  assert.equal(Db.update('Snapshots', 'date', '2026-11-21', { slots_filled: '9' }, { all: true }), false);
});

// Review fix (Gemini re-review on PR #8)
test('Db.update: spaces around a key are ignored on both sides; an all-space key matches nothing', () => {
  const env = setupEnv();
  const { Db } = env.context;
  Db.append('Families', { id: 'fam-1 ', name: 'A', active: 'TRUE' });
  Db.append('Families', { id: '', name: 'Blank', active: 'TRUE' });
  const key = Db.readTable('Families')[0].id; // 'fam-1 ', as read back
  assert.equal(Db.update('Families', 'id', key, { name: 'B' }), true);
  assert.equal(Db.update('Families', 'id', ' fam-1', { name: 'C' }), true);
  assert.equal(Db.update('Families', 'id', '   ', { name: 'X' }), false);
  assert.deepEqual(Db.readTable('Families').map((r) => r.name), ['C', 'Blank']);
});

// Issue 66: the chart grows by each judge's date registered.
test('Stats: from the judges list, an area that steps up on each date registered and runs to today', () => {
  const judges = [
    { id: 'rj-1', slots: '3', first_seen_date: '2026-11-10', active: 'TRUE' },
    { id: 'rj-2', slots: '4', first_seen_date: '2026-11-11', active: 'TRUE' },
    { id: 'rj-3', slots: '5', first_seen_date: '', active: 'TRUE' }, // no date: counts from the recruiting start
    { id: 'rj-4', slots: '0', first_seen_date: '2026-11-20', active: 'TRUE' }, // a judge, no slots
    { id: 'rj-5', slots: '9', first_seen_date: '2026-11-12', active: 'FALSE' }, // removed: counts for no one
    { id: 'rj-6', slots: '2', first_seen_date: '2026-10-01', active: 'TRUE' }, // before the start: counts from it
    { id: 'rj-7', slots: '1', first_seen_date: '2027-03-01' }, // after today: counts today (blank active = active)
  ];
  const s = build([{ date: '2026-11-05', slots_filled: '99', judges: '40' }], '2026-11-30', { judges });
  assert.equal(s.slots, 15);
  assert.equal(s.judges, 6);
  assert.equal(s.updated, '2026-11-30');
  assert.deepEqual(s.chart.points.map((p) => [p.date, p.slots, Boolean(p.step)]), [
    ['2026-11-01', 7, false], ['2026-11-09', 7, true], ['2026-11-10', 10, false], ['2026-11-11', 14, false],
    ['2026-11-19', 14, true], ['2026-11-20', 14, false], ['2026-11-29', 14, true], ['2026-11-30', 15, false],
  ]);
  assert.doesNotMatch(JSON.stringify(s), /rj-/); // totals and dates only
  // A milestone is judged by the curve on its date.
  const later = build([], '2027-01-27', { judges: [{ id: 'a', slots: '200', first_seen_date: '2026-12-20' }] });
  assert.equal(later.milestones.find((m) => m.date === '2026-12-25').status, 'met');
});

test('Stats: the first registration after the start gets a 0 point at the start; no active judge falls back to Snapshots', () => {
  const s = build([], '2026-11-30', { judges: [{ id: 'a', slots: '3', first_seen_date: '2026-11-30', active: 'TRUE' }] });
  assert.deepEqual(s.chart.points.map((p) => [p.date, p.slots, Boolean(p.step)]), [['2026-11-01', 0, true], ['2026-11-29', 0, true], ['2026-11-30', 3, false]]);
  const snap = build([{ date: '2026-11-05', slots_filled: '9', judges: '4' }], '2026-11-30', { judges: [{ id: 'a', slots: '3', active: 'FALSE' }] });
  assert.equal(snap.slots, 9);
  assert.deepEqual(snap.chart.points, [{ date: '2026-11-05', slots: 9, judges: 4 }]); // the judges count rides along for the sparkline
});

test('Stats: after the tournament starts, the judges area still runs to the first tournament day (Gemini review on #69)', () => {
  const s = build([], '2027-01-29', { judges: [{ id: 'a', slots: '30', first_seen_date: '2027-01-15' }] });
  const pts = s.chart.points;
  assert.deepEqual(pts[pts.length - 1], { date: '2027-01-28', slots: 30, judges: 1, step: true });
  assert.ok(pts.every((p) => p.date <= '2027-01-28'));
  assert.equal(s.slots, 30);
});

test('Stats: the club names and the recruitment lead ride along for the title, header and help', () => {
  const s = Stats.build({ config: { ...CONFIG, club_short_name: 'LPSD', club_full_name: 'Lake Park Speech', lead_name: 'Pat Doe', lead_phone: '' },
    milestones: MILESTONES, snapshots: [], today: '2026-11-30' });
  assert.deepEqual(s.club, { shortName: 'LPSD', fullName: 'Lake Park Speech' });
  assert.deepEqual(s.lead, { name: 'Pat Doe', phone: '', email: 'club@example.com' });
});
