'use strict';
// Tests for public progress (src/shared/stats.js) and the admin's daily slot count (src/server/stats.js).
// All people and addresses are made up (example.com).
const test = require('node:test');
const assert = require('node:assert/strict');
const Stats = require('../src/shared/stats.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));

const CONFIG = {
  tournament_name: 'Moorhead, MN Qualifier', tournament_start: '2027-01-28', tournament_end: '2027-01-30',
  venue: 'Salem Church', slot_need: 356, slot_target: 380, recruiting_start: '2026-11-01',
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

// Server: publicStats and saveSnapshot, run against the in-memory fake.
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
];

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0); // Nov 30, noon in Moorhead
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
  assert.doesNotMatch(JSON.stringify(s), /admin@example|parent@example|Alex|r-admin/);
});

test('saveSnapshot: needs a valid session and the admin role', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.saveSnapshot('', { date: '2026-11-30', slots: 5 })), { ok: false, signedIn: false });
  const parent = env.signIn('parent@example.com');
  assert.match(env.context.saveSnapshot(parent, { date: '2026-11-30', slots: 5 }).message, /Only an admin/);
  assert.equal(env.context.Db.readTable('Snapshots').length, 0);
});

test('saveSnapshot: rejects bad input', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const bad = [
    [{ date: '2026-12-01', slots: 5 }, /future/],
    [{ date: '2026-10-31', slots: 5 }, /before recruiting/],
    [{ date: '2026-02-30', slots: 5 }, /Pick a date/],
    [{ date: '=1+1', slots: 5 }, /Pick a date/],
    [{ date: '2026-11-30', slots: -1 }, /whole number/],
    [{ date: '2026-11-30', slots: '2.5' }, /whole number/],
    [{ date: '2026-11-30', slots: '' }, /whole number/],
    [{ date: '2026-11-30', slots: 5, judges: 'some' }, /Judges/],
    [null, /Pick a date/],
  ];
  bad.forEach(([entry, msg]) => assert.match(env.context.saveSnapshot(admin, entry).message, msg));
  assert.equal(env.context.Db.readTable('Snapshots').length, 0);
});

test('saveSnapshot: saves, replaces the same day, audits, and refreshes the public numbers', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  assert.equal(env.context.publicStats().slots, 0); // now cached
  const first = plain(env.context.saveSnapshot(admin, { date: '2026-11-30', slots: '40', judges: '' }));
  assert.equal(first.ok, true);
  assert.equal(first.stats.slots, 40); // cache was cleared
  const again = plain(env.context.saveSnapshot(admin, { date: '2026-11-30', slots: 42, judges: '17' }));
  assert.equal(again.stats.slots, 42);
  assert.equal(again.stats.judges, 17);
  const rows = plain(env.context.Db.readTable('Snapshots'));
  assert.deepEqual(rows, [{ date: '2026-11-30', slots_filled: '42', judges: '17', asks: '', source: 'manual' }]);
  const audit = env.context.Db.readTable('AuditLog').filter((r) => r.action === 'snapshot_save');
  assert.deepEqual(audit.map((r) => [r.actor_id, r.row_id, r.summary]), [['r-admin', '2026-11-30', 'Slots 40'], ['r-admin', '2026-11-30', 'Slots 42, judges 17']]);
  assert.equal(env.lock.held, false);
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

test('saveSnapshot: replaces every row for the day, so a pasted duplicate cannot hide the new count', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  env.context.Db.append('Snapshots', { date: '2026-11-29', slots_filled: '10', judges: '', asks: '', source: 'manual' });
  env.context.Db.append('Snapshots', { date: '2026-11-29', slots_filled: '20', judges: '', asks: '', source: 'manual' });
  const r = plain(env.context.saveSnapshot(admin, { date: '2026-11-29', slots: 50 }));
  assert.equal(r.stats.slots, 50);
  assert.deepEqual(env.context.Db.readTable('Snapshots').map((row) => row.slots_filled), ['50', '50']);
});

test('saveSnapshot: refuses a date after the tournament ended', () => {
  const env = setupEnv();
  env.context.authNow_ = () => Date.UTC(2027, 1, 5, 18, 0, 0);
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.saveSnapshot(admin, { date: '2027-02-05', slots: 400 }).message, /after the tournament ended/);
  assert.equal(env.context.Db.readTable('Snapshots').length, 0);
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
