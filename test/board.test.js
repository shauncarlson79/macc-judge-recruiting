'use strict';
// Tests for club progress (src/shared/board.js, src/server/board.js). Every person here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Board = require('../src/shared/board.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const student = (id, first, initial, fam, extra = {}) => ({ id, first_name: first, last_initial: initial, role: 'student', family_id: fam, is_student: 'TRUE', active: 'TRUE', ...extra });
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  student('r-s1', 'Sam', 'E', 'fam-a'),
  student('r-s2', 'Sky', 'E', 'fam-a'),
  student('r-s3', 'Robin', 'S', 'fam-b', { email: 'robin@example.com' }),
  student('r-s4', 'Old', 'O', 'fam-b', { active: 'FALSE' }),
];
const FAMS = [{ id: 'fam-a', name: 'Evans', active: 'TRUE' }, { id: 'fam-b', name: 'Smith', active: 'TRUE' }];
const STATUSES = [{ id: 'st-asked', stage: 'asked' }, { id: 'st-yes', stage: 'said_yes' }, { id: 'st-reg', stage: 'registered' }, { id: 'st-no', stage: 'declined' }];
const TYPES = [{ id: 'jt-community', counts_toward_goal: 'TRUE' }, { id: 'jt-parent', counts_toward_goal: 'FALSE' }];
const inv = (id, who, status, created, type = 'jt-community') => ({ id, credited_to_id: who, status_id: status, created_at: created, judge_type_id: type });
const INVITES = [
  inv('i1', 'r-s1', 'st-asked', '2026-11-02T15:00:00Z'),
  inv('i2', 'r-s1', 'st-yes', '2026-11-09'),
  inv('i3', 'r-s3', 'st-reg', '2026-11-10'),
  inv('i4', 'r-s3', 'st-no', '2026-11-10'),
  inv('i5', 'r-s3', 'st-asked', '2026-11-30T05:30:00Z'), // Nov 29 in Central time
  inv('i6', 'r-s2', 'st-yes', '2026-11-12', 'jt-parent'), // doesn't count toward the goal
  inv('i7', 'r-s4', 'st-asked', '2026-11-12'), // inactive student
];
const build = () => Board.build({ invites: INVITES, statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
  recruitingStart: '2026-11-01', today: '2026-11-30', timeZone: 'America/Chicago' });

test('Board.build: standings by asks and by said yes, ties share a place, non-counting rows left out', () => {
  const b = plain(build());
  assert.equal(b.total_asks, 5);
  assert.deepEqual(b.students.by_asks.map((r) => [r.name, r.value, r.other, r.place]),
    [['Robin S.', 3, 1, 1], ['Sam E.', 2, 1, 2], ['Sky E.', 0, 0, 3]]);
  assert.deepEqual(b.students.by_yes.map((r) => [r.name, r.value, r.place]), [['Robin S.', 1, 1], ['Sam E.', 1, 1], ['Sky E.', 0, 3]]);
  assert.deepEqual(b.families.by_asks.map((r) => [r.name, r.value]), [['Smith', 3], ['Evans', 2]]);
  assert.doesNotMatch(JSON.stringify(b), /i1|credited|first_name|email/); // no invite details
});

test('Board.build: club funnel and asks per Monday-to-Sunday week in Central time', () => {
  const b = plain(build());
  assert.deepEqual(b.funnel.map((f) => [f.stage, f.count]), [['asked', 2], ['interested', 0], ['said_yes', 1], ['registered', 1], ['declined', 1]]);
  assert.deepEqual(b.weeks, [
    { start: '2026-10-26', asks: 0 }, { start: '2026-11-02', asks: 1 }, { start: '2026-11-09', asks: 3 },
    { start: '2026-11-16', asks: 0 }, { start: '2026-11-23', asks: 1 }, { start: '2026-11-30', asks: 0 },
  ]);
  assert.equal(Board.mondayOf('2026-11-29'), '2026-11-23');
  assert.equal(Board.mondayOf('2026-11-30'), '2026-11-30');
});

test('Board.forViewer: top 10 students and top 5 families, plus your own places below the cut', () => {
  const many = [];
  for (let i = 0; i < 12; i++) many.push(student('s' + i, 'Kid' + String.fromCharCode(65 + i), 'K', 'fam-a'));
  const invites = many.slice(0, 11).map((s, i) => inv('x' + i, s.id, 'st-asked', '2026-11-10'));
  const b = Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster: many, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' });
  const v = plain(Board.forViewer(b, ['s11'], 'fam-a'));
  assert.equal(v.students.by_asks.top.length, 10);
  assert.deepEqual(v.students.by_asks.you.map((r) => [r.id, r.place]), [['s11', 12]]);
  assert.deepEqual(v.families.by_asks.you, []); // already in the top 5
});

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  FAMS.forEach((f) => env.context.Db.append('Families', f));
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}

test('clubBoard: members only, cached club-wide, and admins see just the top lists', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.clubBoard('bad')), { ok: false, signedIn: false });
  const r = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(r.ok, true);
  assert.equal(r.students.by_asks.top.length, 3);
  assert.ok(env.cache.has('club-board:v1'));
  assert.deepEqual(plain(env.context.clubBoard(env.signIn('admin@example.com'))).students.by_asks.you, []);
});

// PR #20 review fixes.
test('Board.build: a mistyped stage counts as Asked, so the funnel always adds up', () => {
  const statuses = [{ id: 'st-asked', stage: 'asked' }, { id: 'st-typo', stage: 'said_yes ' }, { id: 'st-bad', stage: 'maybe' }];
  const invites = [inv('a', 'r-s1', 'st-typo', '2026-11-10'), inv('b', 'r-s1', 'st-bad', '2026-11-10')];
  const b = plain(Board.build({ invites, statuses, judgeTypes: TYPES, roster: ROSTER, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.equal(b.funnel.reduce((n, f) => n + f.count, 0), b.total_asks);
  assert.equal(b.funnel.find((f) => f.stage === 'said_yes').count, 1); // trimmed, still known
});

test('clubBoard: your place matches trimmed ids, and an admin who is also a parent just sees the top', () => {
  const env = setupEnv();
  env.context.Db.update('Roster', 'id', 'r-admin', { family_id: 'fam-a' });
  const many = [];
  for (let i = 0; i < 12; i++) many.push(student('k' + i, 'Kid' + String.fromCharCode(65 + i), 'K', 'fam-b'));
  many.forEach((r) => env.context.Db.append('Roster', r));
  const families = [];
  for (let i = 0; i < 6; i++) { families.push({ id: 'fx' + i, name: 'Fam' + i, active: 'TRUE' }); env.context.Db.append('Families', families[i]); }
  const admin = plain(env.context.clubBoard(env.signIn('admin@example.com')));
  assert.deepEqual(admin.families.by_asks.you, []);
  assert.deepEqual(admin.students.by_asks.you, []);
  env.context.CacheService.getScriptCache().remove('club-board:v1');
  env.context.Db.update('Roster', 'id', 'r-s3', { id: ' r-s3 ' }); // a stray space typed into the sheet
  const robin = plain(env.context.clubBoard(env.signIn('robin@example.com')));
  assert.equal(robin.students.by_asks.you.length + robin.students.by_asks.top.filter((r) => r.id === 'r-s3').length, 1);
});
