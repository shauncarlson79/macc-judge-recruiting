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

test('Board.build: standings by asks (slots beside them), ties share a place, non-counting rows left out', () => {
  const b = plain(build());
  assert.equal(b.total_asks, 5);
  assert.deepEqual(b.students.by_asks.map((r) => [r.name, r.value, r.other, r.place]),
    [['Robin S.', 3, 0, 1], ['Sam E.', 2, 0, 2], ['Sky E.', 0, 0, 3]]);
  // Issue 59: self-reported "said yes" never reaches club screens.
  assert.equal(b.students.by_yes, undefined);
  assert.equal(b.funnel, undefined);
  assert.doesNotMatch(JSON.stringify(b), /yes/);
  assert.deepEqual(b.families.by_asks.map((r) => [r.name, r.value]), [['Smith', 3], ['Evans', 2]]);
  assert.doesNotMatch(JSON.stringify(b), /i1|credited|first_name|email/); // no invite details
});

test('Board.build: asks per Monday-to-Sunday week in Central time', () => {
  const b = plain(build());
  assert.deepEqual(b.weeks, [
    { start: '2026-10-26', asks: 0 }, { start: '2026-11-02', asks: 1 }, { start: '2026-11-09', asks: 3 },
    { start: '2026-11-16', asks: 0 }, { start: '2026-11-23', asks: 1 }, { start: '2026-11-30', asks: 0 },
  ]);
  assert.equal(Board.mondayOf('2026-11-29'), '2026-11-23');
  assert.equal(Board.mondayOf('2026-11-30'), '2026-11-30');
});

test('Board.forViewer: every student and family, with your own rows flagged in place (Owner, Dec 9 2026)', () => {
  const many = [];
  for (let i = 0; i < 12; i++) many.push(student('s' + i, 'Kid' + String.fromCharCode(65 + i), 'K', 'fam-a'));
  const invites = many.slice(0, 11).map((s, i) => inv('x' + i, s.id, 'st-asked', '2026-11-10'));
  const b = Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster: many, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' });
  const v = plain(Board.forViewer(b, ['s11'], 'fam-a'));
  assert.equal(v.students.by_asks.top.length, 12);
  assert.deepEqual(v.students.by_asks.top.filter((r) => r.you).map((r) => [r.id, r.place]), [['s11', 12]]);
  assert.deepEqual(v.students.by_asks.you, []); // nothing is ever below a cut now
  assert.equal(v.families.by_asks.top.length, b.families.by_asks.length);
  assert.deepEqual(v.families.by_asks.top.filter((r) => r.you).map((r) => r.id), ['fam-a']);
  assert.equal(v.recent.students.by_asks.top.length, 12);
  assert.equal(b.students.by_asks.some((r) => 'you' in r), false); // the shared (cached) board is never changed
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

test('clubBoard: members only, cached club-wide, and admins get no rows flagged as theirs', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.clubBoard('bad')), { ok: false, signedIn: false });
  const r = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(r.ok, true);
  assert.equal(r.students.by_asks.top.length, 3);
  assert.ok(env.cache.has('club-board:v1'));
  const admin = plain(env.context.clubBoard(env.signIn('admin@example.com')));
  assert.deepEqual(admin.students.by_asks.you, []);
  assert.equal(admin.students.by_asks.top.some((r) => r.you), false);
});

// PR #20 review fixes (the funnel test went with the funnel in issue 59): any status still counts as an ask.
test('Board.build: every counted invite is an ask, whatever its status', () => {
  const statuses = [{ id: 'st-asked', stage: 'asked' }, { id: 'st-typo', stage: 'said_yes ' }, { id: 'st-bad', stage: 'maybe' }];
  const invites = [inv('a', 'r-s1', 'st-typo', '2026-11-10'), inv('b', 'r-s1', 'st-bad', '2026-11-10')];
  const b = plain(Board.build({ invites, statuses, judgeTypes: TYPES, roster: ROSTER, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.equal(b.total_asks, 2);
  assert.equal(b.students.by_asks[0].value, 2);
});

// Six families of two students with 4 asks each: 12 students ahead of Robin (3 asks), 6 families ahead of the Evans (2).
function addRivals(env) {
  for (let f = 0; f < 6; f++) {
    env.context.Db.append('Families', { id: 'fx' + f, name: 'Fam' + f, active: 'TRUE' });
    for (let k = 0; k < 2; k++) {
      const id = 'x' + f + k;
      env.context.Db.append('Roster', student(id, 'Kid' + f + k, 'K', 'fx' + f));
      for (let n = 0; n < 4; n++) env.context.Db.append('Invites', inv(id + '-' + n, id, 'st-asked', '2026-11-10'));
    }
  }
}

test('clubBoard: an admin who is also a parent sees every family, none flagged as theirs', () => {
  const env = setupEnv();
  env.context.Db.update('Roster', 'id', 'r-admin', { family_id: 'fam-a' });
  addRivals(env);
  const admin = plain(env.context.clubBoard(env.signIn('admin@example.com')));
  assert.equal(admin.families.by_asks.top.some((r) => r.id === 'fam-a'), true); // listed, though 7th
  assert.equal(admin.families.by_asks.top.some((r) => r.you), false);
  assert.equal(admin.students.by_asks.top.some((r) => r.you), false);
  const pat = plain(env.context.clubBoard(env.signIn('parent@example.com'))); // a parent's own family is flagged
  assert.deepEqual(pat.families.by_asks.top.filter((r) => r.you).map((r) => r.id), ['fam-a']);
});

test('clubBoard: your place matches when the sheet has a stray space in your id', () => {
  const env = setupEnv();
  addRivals(env);
  const sheet = env.spreadsheet.getSheetByName('Roster');
  const col = sheet.rows[0].indexOf('id');
  const row = sheet.rows.find((r) => r[col] === 'r-s3');
  row[col] = ' r-s3 '; // typed into the sheet by hand (Db.update never changes the id column)
  const robin = plain(env.context.clubBoard(env.signIn('robin@example.com')));
  assert.deepEqual(robin.students.by_asks.top.filter((r) => r.you).map((r) => r.id), ['r-s3']);
});

test('Board.build: rows with a blank or space-only id are skipped, not lumped together', () => {
  const roster = [...ROSTER, student(' ', 'Blank', 'B', 'fam-a'), student('', 'Empty', 'E', 'fam-b')];
  const invites = [...INVITES, inv('i8', ' ', 'st-asked', '2026-11-10'), inv(' ', 'r-s1', 'st-asked', '2026-11-10')];
  const families = [...FAMS, { id: ' ', name: 'Nobody', active: 'TRUE' }];
  const b = plain(Board.build({ invites, statuses: [...STATUSES, { id: ' ', stage: 'declined' }], judgeTypes: TYPES, roster, families,
    recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.equal(b.total_asks, 5); // same as without the blank rows
  assert.deepEqual(b.students.by_asks.map((r) => r.name), ['Robin S.', 'Sam E.', 'Sky E.']);
  assert.deepEqual(b.families.by_asks.map((r) => r.name), ['Smith', 'Evans']);
});

test('Board.build: a date that does not exist is left off the weekly chart, but the ask still counts', () => {
  const invites = [inv('a', 'r-s1', 'st-asked', '2026-11-31'), inv('b', 'r-s1', 'st-asked', '2026-02-30')];
  const b = plain(Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
    recruitingStart: '2026-11-01', today: '2026-12-02' }));
  assert.equal(b.total_asks, 2);
  assert.equal(b.weeks.reduce((n, w) => n + w.asks, 0), 0);
});

// Phase 2E-3: slots filled by matched NCFCA sign-ups, and the admins' full leaderboard for the big screen.
const REG = [
  { id: 'rj1', slots: '4' }, { id: 'rj2', slots: '3' }, { id: 'rj3', slots: '5' },
  { id: 'rj4', slots: 'two' }, { id: 'rj5', slots: '6' }, { id: ' ', slots: '9' },
];
const MATCHES = [
  { registered_judge_id: 'rj1', credited_to_id: 'r-s1' },
  { registered_judge_id: 'rj2', credited_to_id: 'r-s3' },
  { registered_judge_id: 'rj3', credited_to_id: 'r-s3' },
  { registered_judge_id: 'rj3', credited_to_id: 'r-s1' }, // the same judge again: counts once, for the first
  { registered_judge_id: 'rj4', credited_to_id: 'r-s2' }, // not a number: no slots
  { registered_judge_id: 'rj5', credited_to_id: 'r-s4' }, // inactive student
  { registered_judge_id: 'rj9', credited_to_id: 'r-s2' }, // no such sign-up
];

test('Board.build: slots from matched sign-ups, each judge once, ranked with asks alongside', () => {
  const b = plain(Board.build({ invites: INVITES, statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
    registered: REG, matches: MATCHES, recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.equal(b.slots_ready, true);
  assert.equal(b.total_slots, 12);
  assert.deepEqual(b.students.by_slots.map((r) => [r.name, r.value, r.asks, r.slots, r.place]),
    [['Robin S.', 8, 3, 8, 1], ['Sam E.', 4, 2, 4, 2], ['Sky E.', 0, 0, 0, 3]]);
  assert.deepEqual(b.families.by_slots.map((r) => [r.name, r.value, r.asks]), [['Smith', 8, 3], ['Evans', 4, 2]]);
  assert.equal(b.students.by_asks[0].slots, 8); // every list carries both numbers
});

test('Board.build: before any import, slots are not ready and everyone has 0', () => {
  const b = plain(build());
  assert.equal(b.slots_ready, false);
  assert.equal(b.total_slots, 0);
  assert.ok(b.students.by_slots.every((r) => r.slots === 0));
});

test('Board.forViewer: the whole student list for everyone, admin or not', () => {
  const roster = [...ROSTER];
  const invites = [];
  for (let i = 0; i < 14; i++) { roster.push(student('s' + i, 'Kid' + i, 'K', 'fam-a')); invites.push(inv('n' + i, 's' + i, 'st-asked', '2026-11-10')); }
  const b = Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' });
  const all = plain(Board.forViewer(b, [], ''));
  assert.equal(all.students.by_slots.top.length, 17);
  assert.equal(all.students.by_asks.top.length, 17);
  assert.equal(plain(Board.forViewer(b, [], '', true)).students.by_slots.top.length, 17);
});

test('clubBoard: slots come from the import tabs, and every member gets the full list', () => {
  const env = setupEnv();
  addRivals(env);
  REG.forEach((r) => env.context.Db.append('RegisteredJudges', r));
  MATCHES.forEach((m) => env.context.Db.append('Matches', m));
  const pat = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(pat.students.by_asks.top.length, 15);
  assert.equal(pat.slots_ready, true);
  assert.equal(pat.total_slots, 12);
  const admin = plain(env.context.clubBoard(env.signIn('admin@example.com')));
  assert.equal(admin.students.by_asks.top.length, 15);
  assert.equal(admin.students.by_slots.top[0].name, 'Robin S.');
});

// PR #29 review fixes.
test('Board.build: within a tie, the other number orders the rows, so inactive people never crowd out active ones', () => {
  const roster = [...ROSTER];
  const invites = [];
  ['Al', 'Bo', 'Cy', 'Di'].forEach((n, i) => roster.push(student('z' + i, n, 'Z', 'fam-a'))); // no asks, no slots
  ['Mo', 'Ny'].forEach((n, i) => { roster.push(student('y' + i, n, 'Y', 'fam-b')); invites.push(inv('yi' + i, 'y' + i, 'st-asked', '2026-11-10')); });
  const b = plain(Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' }));
  const order = b.students.by_slots.map((r) => r.name);
  assert.deepEqual(order.slice(0, 2), ['Mo Y.', 'Ny Y.']); // the askers come first among everyone tied at 0 slots
  // Slots, then asks (Owner, Dec 13 2026): the two askers share 1st, the four with nothing share 3rd.
  assert.deepEqual(b.students.by_slots.slice(0, 2).map((r) => [r.place, r.tied]), [[1, 2], [1, 2]]);
  assert.ok(b.students.by_slots.slice(2).every((r) => r.place === 3 && r.tied === b.students.by_slots.length - 2));
  assert.equal(b.students_waiting, 7); // 3 starting students + 4 new, all with no asks and no slots
});

test('Board.build: a student with matched slots but no logged asks is active, not waiting', () => {
  const b = plain(Board.build({ invites: [], statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
    registered: [{ id: 'rj1', slots: '4' }], matches: [{ registered_judge_id: 'rj1', credited_to_id: 'r-s2' }],
    recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.deepEqual(b.students.by_slots[0], { id: 'r-s2', name: 'Sky E.', value: 4, other: 0, asks: 0, slots: 4, place: 1, r_asks: 0, r_slots: 0, tied: 0 });
  assert.equal(b.students_waiting, 2);
  assert.equal(plain(Board.forViewer(b, [], '')).students_waiting, 2);
});

test('clubBoard: a board cached before slots existed is rebuilt at once', () => {
  const env = setupEnv();
  env.context.CacheService.getScriptCache().put('club-board:v1', JSON.stringify({ total_asks: 0, funnel: [], weeks: [],
    students: { by_asks: [], by_yes: [] }, families: { by_asks: [], by_yes: [] } }), 300);
  const r = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(r.slots_ready, false);
  assert.equal(r.students.by_asks.top.length, 3); // rebuilt from the sheet, not the old empty copy
  assert.ok(r.students.by_asks.top.every((x) => typeof x.asks === 'number'));
});

test('Board.build: ranked by asks, a student with slots but no asks comes before people with no activity', () => {
  const roster = [...ROSTER];
  ['Aa', 'Ab', 'Ac'].forEach((n, i) => roster.push(student('q' + i, n, 'A', 'fam-a'))); // sort before "Sky" by name
  const b = plain(Board.build({ invites: [], statuses: STATUSES, judgeTypes: TYPES, roster, families: FAMS,
    registered: [{ id: 'rj1', slots: '4' }], matches: [{ registered_judge_id: 'rj1', credited_to_id: 'r-s2' }],
    recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.equal(b.students.by_asks[0].name, 'Sky E.');
  assert.equal(b.students.by_slots[0].name, 'Sky E.');
  assert.equal(b.families.by_asks[0].name, 'Evans');
});

// #33: last 7 days.
test('Board.build: last 7 days counts invites logged today and the 6 days before, in Central time', () => {
  const b = plain(build());
  assert.equal(b.recent.since, '2026-11-24');
  // Only i5 (Nov 29 in Central time, Nov 30 in UTC) falls in the window.
  assert.deepEqual(b.recent.students.by_asks.map((r) => [r.name, r.value, r.other, r.place]),
    [['Robin S.', 1, 0, 1], ['Sam E.', 0, 0, 2], ['Sky E.', 0, 0, 2]]);
  assert.deepEqual(b.recent.families.by_asks.map((r) => [r.name, r.value]), [['Smith', 1], ['Evans', 0]]);
  assert.equal(b.students.by_asks[0].value, 3); // season is unchanged
});

test('Board.build: last 7 days edges, asks only, and non-counting rows left out', () => {
  const invites = [
    inv('e1', 'r-s1', 'st-yes', '2026-11-24'), // first day of the window
    inv('e2', 'r-s1', 'st-reg', '2026-11-30T12:00:00Z'), // today
    inv('e3', 'r-s1', 'st-asked', '2026-11-23'), // the day before the window
    inv('e4', 'r-s3', 'st-yes', '2026-12-01'), // after today
    inv('e5', 'r-s2', 'st-yes', '2026-11-28', 'jt-parent'), // doesn't count toward the goal
    inv('e6', 'r-s4', 'st-yes', '2026-11-28'), // inactive student
    inv('e7', 'r-s3', 'st-no', '2026-11-27'),
  ];
  const b = plain(Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
    recruitingStart: '2026-11-01', today: '2026-11-30', timeZone: 'America/Chicago' }));
  assert.deepEqual(b.recent.students.by_asks.map((r) => [r.name, r.value, r.place]), [['Sam E.', 2, 1], ['Robin S.', 1, 2], ['Sky E.', 0, 3]]);
  assert.equal(b.recent.students.by_yes, undefined);
  assert.ok(b.recent.students.by_asks.every((r) => r.slots === 0)); // slots stay season-only
  assert.doesNotMatch(JSON.stringify(b.recent), /e1|credited|first_name|email/);
});

test('Board.build: with no valid today, the last-7-days lists are all zero', () => {
  const b = plain(Board.build({ invites: INVITES, statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
    recruitingStart: '2026-11-01', today: '2026-11-31' }));
  assert.equal(b.recent.since, '');
  assert.ok(b.recent.students.by_asks.every((r) => r.value === 0));
});

test('Board.forViewer: last 7 days lists everyone too, with your own rows flagged', () => {
  const many = [];
  for (let i = 0; i < 12; i++) many.push(student('s' + i, 'Kid' + String.fromCharCode(65 + i), 'K', 'fam-a'));
  const invites = many.slice(0, 11).map((s, i) => inv('x' + i, s.id, 'st-asked', '2026-11-28'));
  const b = Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster: many, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' });
  const v = plain(Board.forViewer(b, ['s11'], 'fam-a'));
  assert.equal(v.recent.since, '2026-11-24');
  assert.equal(v.recent.students.by_asks.top.length, 12);
  assert.deepEqual(v.recent.students.by_asks.top.filter((r) => r.you).map((r) => r.id), ['s11']);
  assert.deepEqual(v.recent.families.by_asks.top.filter((r) => r.you).map((r) => r.id), ['fam-a']);
});

test('clubBoard: a board cached before the last-7-days lists existed, or with said-yes counts, is rebuilt at once', () => {
  const env = setupEnv();
  env.context.CacheService.getScriptCache().put('club-board:v1', JSON.stringify({ total_asks: 0, funnel: [], weeks: [], slots_ready: false,
    students: { by_asks: [], by_yes: [], by_slots: [] }, families: { by_asks: [], by_yes: [], by_slots: [] } }), 300);
  const r = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(r.recent.students.by_asks.top.length, 3);
  assert.equal(r.students.by_asks.top.length, 3);
  // A copy from before issue 59 (it has the funnel and said-yes lists) is rebuilt too.
  env.context.CacheService.getScriptCache().put('club-board:v1', JSON.stringify({ total_asks: 0, funnel: [], weeks: [], slots_ready: false, recent: {},
    students: { by_asks: [], by_yes: [], by_slots: [] }, families: { by_asks: [], by_yes: [], by_slots: [] } }), 300);
  const again = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(again.students.by_asks.top.length, 3);
  assert.equal(again.funnel, undefined);
  assert.doesNotMatch(JSON.stringify(again), /by_yes/);
});

test('Board.build: names are "First Last" when saved (RFC #67), "First L." otherwise', () => {
  const roster = ROSTER.map((r) => (r.id === 'r-s1' ? { ...r, last_name: ' Evans ', phone: '218-555-0100' } : r));
  const b = plain(Board.build({ invites: INVITES, statuses: STATUSES, judgeTypes: TYPES, roster, families: FAMS,
    recruitingStart: '2026-11-01', today: '2026-11-30', timeZone: 'America/Chicago' }));
  assert.deepEqual(b.students.by_asks.map((r) => r.name), ['Robin S.', 'Sam Evans', 'Sky E.']);
  assert.ok(!JSON.stringify(b).includes('555') && !JSON.stringify(b).includes('@')); // never phones or emails
});

// Owner, Dec 7 2026: asks a parent logs as "Me" count in every club number, never in the student standings or a goal.
const PARENT_INVITES = INVITES.concat([
  inv('p1', 'r-pa', 'st-asked', '2026-11-25'),
  inv('p2', 'r-pa', 'st-asked', '2026-11-29T18:00:00Z'),
  inv('p3', 'r-pa', 'st-asked', '2026-11-25', 'jt-parent'), // doesn't count toward the goal
]);
const buildWithParent = () => Board.build({ invites: PARENT_INVITES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
  recruitingStart: '2026-11-01', today: '2026-11-30', timeZone: 'America/Chicago' });

test('Board.build: a parent\'s own asks count in the club total, weeks, last 7 days, and their family, not the student lists', () => {
  const b = plain(buildWithParent());
  assert.equal(b.total_asks, 7);
  assert.equal(b.parent_asks, 2);
  assert.deepEqual(b.students.by_asks.map((r) => r.name), ['Robin S.', 'Sam E.', 'Sky E.']);
  assert.deepEqual(b.families.by_asks.map((r) => [r.name, r.value]), [['Evans', 4], ['Smith', 3]]);
  assert.deepEqual(b.weeks.find((w) => w.start === '2026-11-23'), { start: '2026-11-23', asks: 3 });
  assert.deepEqual(b.recent.families.by_asks.map((r) => [r.name, r.value]), [['Evans', 2], ['Smith', 1]]);
});

test('Board.build: asks_days is the running club total on each day it changed', () => {
  const b = plain(buildWithParent());
  assert.deepEqual(b.asks_days, [
    { date: '2026-11-02', asks: 1 }, { date: '2026-11-09', asks: 2 }, { date: '2026-11-10', asks: 4 },
    { date: '2026-11-25', asks: 5 }, { date: '2026-11-29', asks: 7 },
  ]);
  // Before the recruiting start, or with no readable date: counted from the start. Never past today.
  const early = plain(Board.build({ invites: [inv('e1', 'r-s1', 'st-asked', '2026-10-20'), inv('e2', 'r-s1', 'st-asked', ''),
    inv('e3', 'r-s1', 'st-asked', '2026-12-05')], judgeTypes: TYPES, roster: ROSTER, families: FAMS,
  recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.deepEqual(early.asks_days, [{ date: '2026-11-01', asks: 2 }]);
  assert.equal(early.total_asks, 3);
});

test('Board.build: people lists every active student and parent with asks and slots; the totals match the club', () => {
  const b = plain(Board.build({ invites: PARENT_INVITES, judgeTypes: TYPES, roster: ROSTER, families: FAMS,
    registered: [{ id: 'rj1', slots: '3', active: 'TRUE' }, { id: 'rj2', slots: '2', active: 'TRUE' }],
    matches: [{ registered_judge_id: 'rj1', credited_to_id: 'r-pa' }, { registered_judge_id: 'rj2', credited_to_id: 'r-s3' }],
    recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.deepEqual(b.people.map((p) => [p.name, p.role, p.asks, p.slots]), [
    ['Robin S.', 'student', 3, 2], ['Pat E.', 'parent', 2, 3], ['Sam E.', 'student', 2, 0], ['Sky E.', 'student', 0, 0],
  ]);
  assert.equal(b.people.reduce((n, p) => n + p.asks, 0), b.total_asks);
  assert.equal(b.people.reduce((n, p) => n + p.slots, 0), b.total_slots);
  assert.doesNotMatch(JSON.stringify(b.people), /email|phone|r-admin/); // names and counts only; admins aren't listed
});

test('Board.forViewer: people goes to admins only', () => {
  const b = buildWithParent();
  assert.equal(plain(Board.forViewer(b, ['r-s1'], 'fam-a')).people, undefined);
  assert.equal(plain(Board.forViewer(b, [], '', false)).people, undefined);
  assert.equal(plain(Board.forViewer(b, [], '', true)).people.length, 4);
  const v = plain(Board.forViewer(b, ['r-s1'], 'fam-a'));
  assert.equal(v.parent_asks, 2);
  assert.equal(v.asks_days.length, 5);
});

test('clubBoard: the club ask goal for everyone, every person\'s numbers for admins only', () => {
  const env = setupEnv();
  env.context.Db.append('Invites', inv('pz', 'r-pa', 'st-asked', '2026-11-25'));
  const pat = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(pat.people, undefined);
  assert.equal(pat.parent_asks, 1);
  assert.equal(typeof pat.ask_goal, 'number');
  assert.ok(pat.ask_goal > 0);
  const admin = plain(env.context.clubBoard(env.signIn('admin@example.com')));
  assert.deepEqual(admin.people.map((p) => p.name).sort(), ['Pat E.', 'Robin S.', 'Sam E.', 'Sky E.']);
  assert.equal(admin.ask_goal, pat.ask_goal);
});

test('Board.build: a parent with no family still gets their judges\' slots on their own row; blank ids never match (Gemini review on #71)', () => {
  const roster = ROSTER.concat([
    { id: 'r-pb', first_name: 'Lee', last_initial: 'N', role: 'parent', family_id: '', is_student: 'FALSE', active: 'TRUE' },
    { id: ' ', first_name: 'Stray', last_initial: 'S', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  ]);
  const b = plain(Board.build({ invites: INVITES, judgeTypes: TYPES, roster, families: FAMS,
    registered: [{ id: 'rj1', slots: '3', active: 'TRUE' }, { id: 'rj2', slots: '2', active: 'TRUE' }],
    matches: [{ registered_judge_id: 'rj1', credited_to_id: 'r-pb' }, { registered_judge_id: 'rj2', credited_to_id: '' }],
    recruitingStart: '2026-11-01', today: '2026-11-30' }));
  assert.equal(b.people.find((p) => p.id === 'r-pb').slots, 3);
  assert.equal(b.total_slots, 3);
  assert.equal(b.people.reduce((n, p) => n + p.slots, 0), b.total_slots);
  assert.deepEqual(b.families.by_slots.map((r) => r.value), [0, 0]); // no family to credit
});

// Activity by person (admins only, Owner Dec 12 2026): [today, last 7 days, last 30 days].
const actBuild = (extra = {}) => Board.build({
  invites: [
    inv('a1', 'r-s1', 'st-asked', '2026-11-30T15:00:00Z'), // today (Central)
    inv('a2', 'r-s1', 'st-asked', '2026-11-24'), // 6 days ago: in the last 7
    inv('a3', 'r-s1', 'st-asked', '2026-11-23'), // 7 days ago: last 30 only
    inv('a4', 'r-s3', 'st-asked', '2026-10-31'), // 30 days ago: none
    inv('a5', 'r-pa', 'st-asked', '2026-12-01T05:00:00Z'), // Nov 30 at 11 PM Central: today
    inv('a6', 'r-s2', 'st-asked', '2026-11-30', 'jt-parent'), // doesn't count toward the goal
    inv('a7', 'r-s4', 'st-asked', '2026-11-30'), // inactive student
  ],
  contacts: [
    { invite_id: 'a1', created_at: '2026-11-30T15:00:00Z' }, // saved with the ask: not a follow-up
    { invite_id: 'a1', created_at: '2026-11-30T20:00:00Z' },
    { invite_id: 'a4', created_at: '2026-10-31' }, // saved with the ask
    { invite_id: 'a4', created_at: '2026-11-28' }, // Robin's follow-up, 2 days ago
    { invite_id: 'a4', created_at: '2026-12-02' }, // after today: skipped
    { invite_id: 'nope', created_at: '2026-11-30' }, // no such ask
  ],
  orgContacts: [
    { entered_by_id: 'r-pa', created_at: '2026-11-30T16:00:00Z' },
    { entered_by_id: 'r-s3', created_at: '2026-11-10' },
    { entered_by_id: 'r-admin', created_at: '2026-11-30' }, // admins aren't in the chart
    { entered_by_id: 'r-s4', created_at: '2026-11-30' }, // inactive
  ],
  judgeTypes: TYPES, roster: ROSTER, families: FAMS, recruitingStart: '2026-10-01', today: '2026-11-30', timeZone: 'America/Chicago', ...extra,
});

test('Board.build: activity counts asks, follow-ups, and org contacts for today, 7 days, and 30 days', () => {
  const a = plain(actBuild()).activity;
  assert.equal(a.today, '2026-11-30');
  assert.deepEqual(a.since, ['2026-11-30', '2026-11-24', '2026-11-01']);
  const by = Object.fromEntries(a.people.map((p) => [p.name, [p.role, p.asks, p.follow_ups, p.org_contacts]]));
  assert.deepEqual(by, {
    'Pat E.': ['parent', [1, 1, 1], [0, 0, 0], [1, 1, 1]],
    'Robin S.': ['student', [0, 0, 0], [0, 1, 1], [0, 0, 1]],
    'Sam E.': ['student', [1, 2, 3], [1, 1, 1], [0, 0, 0]],
    'Sky E.': ['student', [0, 0, 0], [0, 0, 0], [0, 0, 0]],
  });
  assert.deepEqual(a.people.map((p) => p.name), ['Pat E.', 'Robin S.', 'Sam E.', 'Sky E.']); // by name
  assert.doesNotMatch(JSON.stringify(a), /a1|invite|credited|email/); // counts and roster names only
});

test('Board.build: with no valid today, activity is all zero', () => {
  const a = plain(actBuild({ today: '' })).activity;
  assert.ok(a.people.every((p) => [...p.asks, ...p.follow_ups, ...p.org_contacts].every((n) => n === 0)));
});

test('Board.forViewer: activity goes to admins only', () => {
  const b = actBuild();
  assert.equal(Board.forViewer(b, ['r-s1'], 'fam-a', false).activity, undefined);
  assert.equal(plain(Board.forViewer(b, [], '', true)).activity.people.length, 4);
});

test('clubBoard: activity from the Contacts and OrgContacts tabs, for admins only; an older cached board is rebuilt', () => {
  const env = setupEnv();
  env.context.CacheService.getScriptCache().put('club-board:v1', JSON.stringify({ total_asks: 0, weeks: [], slots_ready: false, recent: {}, asks_days: [],
    students: { by_asks: [], by_slots: [] }, families: { by_asks: [], by_slots: [] } }), 300);
  env.context.Db.append('Invites', inv('c1', 'r-s3', 'st-asked', '2026-11-30T15:00:00Z'));
  env.context.Db.append('Contacts', { id: 'ct1', invite_id: 'c1', created_at: '2026-11-30T15:00:00Z' });
  env.context.Db.append('Contacts', { id: 'ct2', invite_id: 'c1', created_at: '2026-11-30T17:00:00Z' });
  env.context.Db.append('OrgContacts', { id: 'oc1', entered_by_id: 'r-s3', created_at: '2026-11-29T17:00:00Z' });
  const member = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(member.activity, undefined);
  const admin = plain(env.context.clubBoard(env.signIn('admin@example.com')));
  const robin = admin.activity.people.find((p) => p.name === 'Robin S.');
  assert.deepEqual([robin.asks, robin.follow_ups, robin.org_contacts], [[1, 1, 1], [1, 1, 1], [0, 1, 1]]);
});

test('Board.build: places use the other number as a tie-break; only rows equal on both share a place (Owner, Dec 13 2026)', () => {
  const roster = [...ROSTER];
  const invites = [];
  // Ann: 3 asks, Ben: 2, Cal: 2, Dot: 1; nobody has slots yet.
  [['Ann', 3], ['Ben', 2], ['Cal', 2], ['Dot', 1]].forEach(([n, k], i) => {
    roster.push(student('t' + i, n, 'T', 'fam-a'));
    for (let j = 0; j < k; j++) invites.push(inv('t' + i + '-' + j, 't' + i, 'st-asked', '2026-11-10'));
  });
  const b = plain(Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' }));
  const top = b.students.by_slots.slice(0, 4).map((r) => [r.name, r.place, r.tied]);
  assert.deepEqual(top, [['Ann T.', 1, 0], ['Ben T.', 2, 2], ['Cal T.', 2, 2], ['Dot T.', 4, 0]]);
});

test('Board.build: 7-day gains: asks by the day logged; slots by the later of Date registered and the credit decision', () => {
  const invites = [inv('w1', 'r-s1', 'st-asked', '2026-11-28'), inv('w2', 'r-s1', 'st-asked', '2026-11-01'), inv('w3', 'r-pa', 'st-asked', '2026-11-29')];
  const registered = [
    { id: 'rj1', slots: '4', first_seen_date: '2026-11-27' }, // new this week
    { id: 'rj2', slots: '2', first_seen_date: '2026-11-02' }, // old judge, credited this week
    { id: 'rj3', slots: '3', first_seen_date: '2026-11-02' }, // old judge, old credit
    { id: 'rj4', slots: '5', first_seen_date: '2026-11-28' }, // new, credited to a parent
  ];
  const matches = [
    { registered_judge_id: 'rj1', credited_to_id: 'r-s1', decided_at: '2026-11-27T18:00:00Z' },
    { registered_judge_id: 'rj2', credited_to_id: 'r-s3', decided_at: '2026-11-29T18:00:00Z' },
    { registered_judge_id: 'rj3', credited_to_id: 'r-s3', decided_at: '2026-11-03T18:00:00Z' },
    { registered_judge_id: 'rj4', credited_to_id: 'r-pa', decided_at: '2026-11-28T18:00:00Z' },
  ];
  const b = plain(Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS, registered, matches,
    recruitingStart: '2026-11-01', today: '2026-11-30', timeZone: 'America/Chicago' }));
  const by = Object.fromEntries(b.students.by_slots.map((r) => [r.id, r]));
  assert.deepEqual([by['r-s1'].r_asks, by['r-s1'].r_slots], [1, 4]);
  assert.deepEqual([by['r-s3'].slots, by['r-s3'].r_slots], [5, 2]);
  const fam = Object.fromEntries(b.families.by_slots.map((r) => [r.name, r]));
  assert.deepEqual([fam.Evans.r_asks, fam.Evans.r_slots], [2, 9]); // Sam's 1 + the parent's 1; Sam's 4 + the parent's 5
  assert.deepEqual(b.week, { asks: 2, slots: 11, active_students: 2 });
  assert.deepEqual(plain(Board.forViewer(b, [], '')).week, b.week);
});

test('clubBoard: a board cached before the 7-day gains and ties (no week) is rebuilt at once (review on #83)', () => {
  const env = setupEnv();
  env.context.CacheService.getScriptCache().put('club-board:v1', JSON.stringify({ total_asks: 0, weeks: [], slots_ready: false, recent: {},
    asks_days: [], activity: null, students: { by_asks: [], by_slots: [] }, families: { by_asks: [], by_slots: [] } }), 300);
  const r = plain(env.context.clubBoard(env.signIn('parent@example.com')));
  assert.equal(r.students.by_asks.top.length, 3); // rebuilt from the sheet, not the old empty copy
  assert.ok(r.week && typeof r.week.asks === 'number');
  assert.ok(r.students.by_asks.top.every((x) => typeof x.tied === 'number'));
});

// Speed review (Dec 20 2026): the hub's club asks without building the whole board, and a cached board that stays
// under the script cache's 100 KB limit.
test('Board.totalAsks: the same count as the full board, parents\u2019 asks included', () => {
  const invites = INVITES.concat([inv('p1', 'r-pa', 'st-asked', '2026-11-20'), inv('p2', 'r-pa', 'st-asked', '2026-11-20', 'jt-parent'),
    inv('n1', 'nobody', 'st-asked', '2026-11-20'), inv(' ', 'r-s1', 'st-asked', '2026-11-20'), { ...inv('t1', ' r-s1 ', 'st-asked', '2026-11-21') }]);
  const full = Board.build({ invites, statuses: STATUSES, judgeTypes: TYPES, roster: ROSTER, families: FAMS, recruitingStart: '2026-11-01', today: '2026-11-30' });
  assert.equal(Board.totalAsks(invites, TYPES, ROSTER), full.total_asks);
  assert.equal(Board.totalAsks([], TYPES, ROSTER), 0);
});

test('clubBoard: a board bigger than 100 KB is still cached (gzipped), and reads back the same', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const many = [];
  for (let i = 0; i < 400; i++) many.push(student('big' + i, 'Student' + i + 'Firstname', 'L', 'fam-a', { last_name: 'Longlastname' + i }));
  Db.appendRows('Roster', many);
  Db.appendRows('Invites', many.map((s, i) => ({ id: 'bi' + i, credited_to_id: s.id, status_id: 'st-asked', judge_type_id: 'jt-community', created_at: '2026-11-' + String(1 + (i % 29)).padStart(2, '0') + 'T15:00:00Z' })));
  const token = env.signIn('admin@example.com');
  const first = plain(env.context.clubBoard(token));
  const raw = env.cache.get('club-board:v1');
  assert.ok(raw && raw.startsWith('gz:'), 'cached, compressed');
  const json = JSON.stringify(JSON.parse(Buffer.from(require('node:zlib').gunzipSync(Buffer.from(raw.slice(3), 'base64'))).toString('utf8')));
  assert.ok(json.length > 100 * 1024, 'too big to cache as plain JSON (' + json.length + ' bytes)');
  Db.forgetAll();
  const second = plain(env.context.clubBoard(token));
  assert.deepEqual(second, first, 'the cached copy gives the same answer');
});

test('clubBoard: a plain JSON copy cached before compression is still used', () => {
  const env = setupEnv();
  const token = env.signIn('parent@example.com');
  const fresh = plain(env.context.clubBoard(token));
  const saved = JSON.parse(require('node:zlib').gunzipSync(Buffer.from(env.cache.get('club-board:v1').slice(3), 'base64')).toString('utf8'));
  saved.total_asks = 99; // marks the copy, to see it was used
  env.cache.set('club-board:v1', JSON.stringify(saved));
  assert.equal(plain(env.context.clubBoard(token)).total_asks, 99);
  assert.notEqual(fresh.total_asks, 99);
  env.cache.set('club-board:v1', 'gz:not really gzip');
  assert.equal(plain(env.context.clubBoard(token)).total_asks, fresh.total_asks, 'a damaged copy is rebuilt');
});

test('hubData: with no cached board, club asks are counted without building the board', () => {
  const env = setupEnv();
  const token = env.signIn('parent@example.com');
  const board = plain(env.context.clubBoard(token));
  env.cache.delete('club-board:v1');
  const hub = plain(env.context.hubData(token, 'r-s1'));
  assert.equal(hub.ok, true);
  assert.equal(hub.club.asks, board.total_asks);
  assert.equal(env.cache.has('club-board:v1'), false, 'the board was not built for one number');
});
