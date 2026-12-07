'use strict';
// Tests for registered judges (src/shared/judges.js, src/server/admin-judges.js). Every person here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Judges = require('../src/shared/judges.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_name: 'Adams', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_name: 'Evans', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-s1', email: '', first_name: 'Sam', last_name: 'Evans', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-s3', email: 'robin@example.com', first_name: 'Robin', last_initial: 'S', role: 'student', family_id: 'fam-b', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-old', email: 'old@example.com', first_name: 'Oli', last_name: 'Old', last_initial: 'O', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'FALSE' },
];
const TYPES = [{ id: 'jt-community', label: 'Community', active: 'TRUE' }, { id: 'jt-gone', label: 'Gone', active: 'FALSE' }];
const GOOD = { first_name: ' Maria ', last_name: 'Lopez', judge_type_id: 'jt-community', email: 'Maria@Example.com', phone: '(555) 010-2000', referred_by_id: 'r-s1', slots: '3' };
const check = (patch) => Judges.validate({ ...GOOD, ...patch }, { rows: [], judgeTypes: TYPES, roster: ROSTER });

test('Judges.validate: cleans a good judge', () => {
  const r = check({});
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.value, { first_name: 'Maria', last_name: 'Lopez', judge_type_id: 'jt-community', judge_type: 'Community', email: 'maria@example.com', phone: '(555) 010-2000', slots: '3', first_seen_date: '' });
  assert.equal(r.referred_by_id, 'r-s1');
  assert.equal(check({ referred_by_id: '', email: '', phone: '' }).ok, true); // unassigned, no contact details
  assert.equal(check({ referred_by_id: 'r-pa' }).ok, true); // parents can be credited
  // Issue 57: registered on NCFCA before picking any slots.
  const zero = check({ slots: '0' });
  assert.equal(zero.ok, true, zero.message);
  assert.equal(zero.value.slots, '0');
  assert.match(check({ slots: '100' }).message, /from 0 to 99/);
});

test('Judges.validate: date registered defaults to today, from the recruiting start to today; an edit keeps its date', () => {
  const opts = { rows: [], judgeTypes: TYPES, roster: ROSTER, today: '2026-12-07', recruitingStart: '2026-11-01' };
  const v = (patch, o = opts) => Judges.validate({ ...GOOD, ...patch }, o);
  assert.equal(v({}).value.first_seen_date, '2026-12-07'); // blank = today
  assert.equal(v({ date_registered: ' 2026-11-15 ' }).value.first_seen_date, '2026-11-15');
  assert.equal(v({ date_registered: '2026-11-01' }).ok, true); // the first day counts
  assert.match(v({ date_registered: '2026-12-08' }).message, /future/);
  assert.match(v({ date_registered: '2026-10-31' }).message, /before recruiting started/);
  assert.match(v({ date_registered: '2026-02-30' }).message, /look right/);
  assert.match(v({ date_registered: '12/1/2026' }).message, /look right/);
  // An edit may keep a date outside today's range (typed into the sheet, or before a recruiting start change).
  const rows = [{ id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', judge_type_id: 'jt-community', slots: '3', first_seen_date: '2026-10-20', active: 'TRUE' }];
  const kept = v({ id: 'rj-1', date_registered: '2026-10-20' }, { ...opts, rows });
  assert.equal(kept.ok, true, kept.message);
  assert.equal(kept.value.first_seen_date, '2026-10-20');
  assert.match(v({ id: 'rj-1', date_registered: '2026-10-21' }, { ...opts, rows }).message, /before recruiting started/);
  // Gemini review on #69: an edit with a blank date keeps the saved value, even a blank or bad one (not today).
  const noDate = [{ ...rows[0], first_seen_date: '' }];
  assert.equal(v({ id: 'rj-1', date_registered: '' }, { ...opts, rows: noDate }).value.first_seen_date, '');
  assert.equal(v({ id: 'rj-1', date_registered: '' }, { ...opts, rows }).value.first_seen_date, '2026-10-20');
  assert.equal(v({ id: 'rj-1', date_registered: '2026-11-20' }, { ...opts, rows: noDate }).value.first_seen_date, '2026-11-20');
  // Before recruiting starts, judges can still be added: an earlier date is allowed, and blank is today.
  const early = { ...opts, today: '2026-10-20' };
  assert.equal(v({}, early).value.first_seen_date, '2026-10-20');
  assert.equal(v({ date_registered: '2026-10-15' }, early).ok, true);
  assert.match(v({ date_registered: '2026-10-21' }, early).message, /future/);
  // The admin list shows it; a blank or bad date shows as blank.
  const list = Judges.list([...rows, { id: 'rj-2', first_name: 'A', last_name: 'B', slots: '1', first_seen_date: 'soon', active: 'TRUE' }], [], ROSTER, TYPES);
  assert.deepEqual(list.map((j) => j.date_registered), ['', '2026-10-20']);
});

test('Judges.creditFor: judges and slots credited to one recruiter; 0-slot judges count as judges and are listed', () => {
  const rows = [
    { id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', slots: '3', active: 'TRUE' },
    { id: 'rj-2', first_name: 'Ben', last_name: 'king', slots: '0', active: 'TRUE' },
    { id: 'rj-3', first_name: 'Gone', last_name: 'Away', slots: '4', active: 'FALSE' }, // removed: counts for no one
    { id: 'rj-4', first_name: 'Pat', last_name: 'Parent', slots: '2', active: 'TRUE' },
    { id: 'rj-5', first_name: 'Nobody', last_name: 'Yet', slots: '5', active: 'TRUE' }, // unassigned
  ];
  const matches = [
    { registered_judge_id: 'rj-1', credited_to_id: 'r-s1' }, { registered_judge_id: 'rj-2', credited_to_id: ' r-s1 ' },
    { registered_judge_id: 'rj-3', credited_to_id: 'r-s1' }, { registered_judge_id: 'rj-4', credited_to_id: 'r-pa' },
    { registered_judge_id: 'rj-1', credited_to_id: 'r-s3' }, // a later row never moves the credit
    { registered_judge_id: 'rj-5', credited_to_id: '' },
  ];
  assert.deepEqual(plain(Judges.creditFor(rows, matches, 'r-s1')), { judges: 2, slots: 3, no_slots: [{ first_name: 'Ben', last_initial: 'K' }] });
  // A parent's referral counts for the parent only, never for a student in the family.
  assert.deepEqual(plain(Judges.creditFor(rows, matches, 'r-pa')), { judges: 1, slots: 2, no_slots: [] });
  assert.deepEqual(plain(Judges.creditFor(rows, matches, 'r-s3')), { judges: 0, slots: 0, no_slots: [] });
  assert.deepEqual(plain(Judges.creditFor(rows, matches, '')), { judges: 0, slots: 0, no_slots: [] }); // unassigned is no one's
  assert.deepEqual(plain(Judges.creditFor(null, null, 'r-s1')), { judges: 0, slots: 0, no_slots: [] });
});

test('Judges.validate: refuses bad input with a plain message', () => {
  const cases = [
    [{ last_name: '' }, /last name/], [{ first_name: ' ' }, /first name/], [{ first_name: 'x'.repeat(61) }, /60 letters/],
    [{ judge_type_id: '' }, /judge type/], [{ judge_type_id: 'jt-gone' }, /judge type/],
    [{ email: 'nope' }, /email/], [{ phone: 'call me' }, /phone/],
    [{ slots: '' }, /Slots/], [{ slots: '-1' }, /Slots/], [{ slots: '2.5' }, /Slots/], [{ slots: '100' }, /Slots/],
    [{ referred_by_id: 'r-admin' }, /referred/], [{ referred_by_id: 'r-old' }, /referred/], [{ referred_by_id: 'r-nobody' }, /referred/],
    [{ id: 'rj-nobody' }, /wasn.t found/],
  ];
  for (const [patch, re] of cases) {
    const r = check(patch);
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.match(r.message, re, JSON.stringify(patch));
  }
});

test('Judges.validate: an edit keeps a retired judge type and an inactive referrer; a new judge or a change can\u2019t pick them', () => {
  const rows = [{ id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', judge_type_id: 'jt-gone', judge_type: 'Gone', slots: '3', active: 'TRUE' }];
  const matches = [{ registered_judge_id: 'rj-1', credited_to_id: 'r-old', method: 'manual' }];
  const opts = { rows, judgeTypes: TYPES, roster: ROSTER, matches };
  const kept = Judges.validate({ ...GOOD, id: 'rj-1', judge_type_id: 'jt-gone', referred_by_id: 'r-old', slots: '4' }, opts);
  assert.equal(kept.ok, true, kept.message);
  assert.equal(kept.value.judge_type, 'Gone');
  assert.equal(kept.referred_by_id, 'r-old');
  // Changing to them, or a new judge, still needs an active type and an active referrer.
  const rows2 = [{ ...rows[0], judge_type_id: 'jt-community' }];
  assert.match(Judges.validate({ ...GOOD, id: 'rj-1', judge_type_id: 'jt-gone' }, { ...opts, rows: rows2 }).message, /judge type/);
  assert.match(Judges.validate({ ...GOOD, id: 'rj-1', judge_type_id: 'jt-gone', referred_by_id: 'r-old' }, { ...opts, matches: [] }).message, /referred/);
  assert.match(Judges.validate({ ...GOOD, judge_type_id: 'jt-gone' }, opts).message, /judge type/);
  assert.match(Judges.validate({ ...GOOD, referred_by_id: 'r-old' }, opts).message, /referred/);
});

test('Judges.typeIdFor and list: a row with only a type name (saved before its id column existed) gets the matching type', () => {
  const types = [...TYPES, { id: 'jt-old-community', label: 'community', active: 'FALSE' }];
  assert.equal(Judges.typeIdFor({ judge_type_id: ' jt-gone ', judge_type: 'Community' }, types), 'jt-gone'); // an id always wins
  assert.equal(Judges.typeIdFor({ judge_type_id: '', judge_type: ' COMMUNITY ' }, types), 'jt-community'); // active first
  assert.equal(Judges.typeIdFor({ judge_type: 'Gone' }, types), 'jt-gone'); // a retired one still matches
  assert.equal(Judges.typeIdFor({ judge_type: 'Martian' }, types), '');
  assert.equal(Judges.typeIdFor({ judge_type: '' }, types), '');
  const l = Judges.list([{ id: 'j1', first_name: 'Ada', last_name: 'Lovelace', judge_type: 'Community', slots: '2', active: 'TRUE' }], [], ROSTER, types);
  assert.equal(l[0].judge_type_id, 'jt-community');
  // Saving it unchanged keeps working, and stores the id.
  const r = Judges.validate({ ...GOOD, id: 'j1', judge_type_id: 'jt-community' }, { rows: [{ id: 'j1', judge_type: 'Community', active: 'TRUE' }], judgeTypes: TYPES, roster: ROSTER });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.value.judge_type_id, 'jt-community');
  // A name-only row whose type has since been retired can still be saved unchanged.
  const gone = Judges.validate({ ...GOOD, id: 'j1', judge_type_id: 'jt-gone' }, { rows: [{ id: 'j1', judge_type: 'Gone', active: 'TRUE' }], judgeTypes: TYPES, roster: ROSTER });
  assert.equal(gone.ok, true, gone.message);
  assert.equal(gone.value.judge_type_id, 'jt-gone');
});

test('Judges.referrers: active students and parents by full name; an initial when no last name yet', () => {
  assert.deepEqual(Judges.referrers(ROSTER).map((p) => p.name), ['Pat Evans', 'Robin S.', 'Sam Evans']);
});

test('Judges.list and totals: removed judges drop out; the first Matches row says who referred them', () => {
  const rows = [
    { id: 'j1', first_name: 'Ann', last_name: 'Zed', slots: '2', active: 'TRUE' },
    { id: 'j2', first_name: 'Bo', last_name: 'Able', slots: '4', active: '' },
    { id: 'j3', first_name: 'Cy', last_name: 'Gone', slots: '9', active: 'FALSE' },
  ];
  const l = Judges.list(rows, [{ registered_judge_id: 'j1', credited_to_id: 'r-s1' }], ROSTER);
  assert.deepEqual(l.map((j) => [j.last_name, j.referred_by]), [['Able', ''], ['Zed', 'Sam Evans']]);
  assert.deepEqual(Judges.totals(rows), { judges: 2, slots: 6 });
});

test('Judges.findInvite: by email, phone, or full name, only among the referrer’s (or their family’s) invites', () => {
  const invites = [
    { id: 'i1', first_name: 'Maria', last_name: 'Lopez', email: '', phone: '', credited_to_id: 'r-s3' },
    { id: 'i2', first_name: 'M', last_name: 'L', email: 'MARIA@example.com', phone: '', credited_to_id: 'r-s1' },
    { id: 'i3', first_name: 'Other', last_name: 'Name', email: '', phone: '555-010-2000', credited_to_id: 'r-s1' },
  ];
  const judge = { first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', phone: '' };
  assert.equal(Judges.findInvite(judge, 'r-s1', invites, ROSTER).id, 'i2');
  assert.equal(Judges.findInvite(judge, 'r-s3', invites, ROSTER).id, 'i1');
  assert.equal(Judges.findInvite(judge, 'r-pa', invites, ROSTER).id, 'i2'); // a parent: their family's invites
  assert.equal(Judges.findInvite({ first_name: 'X', last_name: 'Y', phone: '(555) 010-2000' }, 'r-s1', invites, ROSTER).id, 'i3');
  assert.equal(Judges.findInvite(judge, '', invites, ROSTER), null);
});

// Server calls, against the in-memory fake.
function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  env.context.Db.append('Families', { id: 'fam-a', name: 'Evans', active: 'TRUE' });
  env.context.Db.append('Families', { id: 'fam-b', name: 'Smith', active: 'TRUE' });
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}
const ENTRY = { first_name: 'Maria', last_name: 'Lopez', judge_type_id: 'jt-community', email: 'maria@example.com', phone: '', referred_by_id: 'r-s1', slots: '3' };

test('judgeSave: saves the date registered, and the public chart grows from it (issue 66)', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  assert.equal(plain(env.context.judgesData(admin)).today, '2026-11-30');
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, date_registered: '2026-11-10' }));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.judges[0].date_registered, '2026-11-10');
  assert.match(env.context.judgeSave(admin, { ...ENTRY, first_name: 'Ana', email: '', date_registered: '2026-12-01' }).message, /future/);
  plain(env.context.judgeSave(admin, { ...ENTRY, first_name: 'Ana', email: '', slots: '2' })); // blank date = today
  const s = plain(env.context.publicStats());
  assert.equal(s.slots, 5);
  assert.equal(s.judges, 2);
  assert.deepEqual(s.chart.points.filter((p) => !p.step).map((p) => [p.date, p.slots]), [['2026-11-10', 3], ['2026-11-30', 5]]);
  assert.deepEqual(plain(env.context.Db.readTable('RegisteredJudges')).map((x) => x.first_seen_date), ['2026-11-10', '2026-11-30']);
});

test('judges calls: need a valid session and the admin role', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.judgesData('')), { ok: false, signedIn: false });
  const parent = env.signIn('parent@example.com');
  assert.match(env.context.judgesData(parent).message, /Only an admin/);
  assert.match(env.context.judgeSave(parent, ENTRY).message, /Only an admin/);
  assert.match(env.context.judgeRemove(parent, 'x').message, /Only an admin/);
  assert.match(env.context.judgesAssign(parent, [{ id: 'x', referred_by_id: '' }]).message, /Only an admin/);
  assert.equal(env.context.Db.readTable('RegisteredJudges').length, 0);
});

test('judgeSave: adds a judge, credits the referrer, marks their invite Registered, and updates the public totals', () => {
  const env = setupEnv();
  env.context.Db.append('Invites', { id: 'inv-1', first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', status_id: 'st-said-yes', credited_to_id: 'r-s1', judge_type_id: 'jt-community', created_at: '2026-11-20T00:00:00Z' });
  const admin = env.signIn('admin@example.com');
  assert.equal(env.context.publicStats().slots, 0); // cached now
  const r = plain(env.context.judgeSave(admin, ENTRY));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.totals, { judges: 1, slots: 3 });
  assert.equal(r.judges[0].referred_by, 'Sam Evans');
  assert.equal(r.judges[0].email, 'maria@example.com'); // admins see contact details
  const m = plain(env.context.Db.readTable('Matches'));
  assert.deepEqual(m.map((x) => [x.registered_judge_id, x.invite_id, x.credited_to_id, x.method]), [[r.saved, 'inv-1', 'r-s1', 'manual']]);
  assert.equal(env.context.Db.readTable('Invites')[0].status_id, 'st-registered');
  const s = plain(env.context.publicStats());
  assert.equal(s.slots, 3);
  assert.equal(s.judges, 1);
  assert.deepEqual(plain(env.context.Db.readTable('Snapshots')).map((x) => [x.date, x.slots_filled, x.judges, x.source]), [['2026-11-30', '3', '1', 'judges']]);
  const audit = JSON.stringify(env.context.Db.readTable('AuditLog'));
  assert.doesNotMatch(audit, /Maria|Lopez|maria@/);
  // Sam's slots show on the board.
  const b = plain(env.context.clubBoard(admin, { full: true }));
  assert.equal(b.total_slots, 3);
  assert.equal(env.lock.held, false);
});

test('judgeSave: a parent referrer counts toward the family only; edits keep one Matches row; remove drops the totals', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const id = env.context.judgeSave(admin, { ...ENTRY, referred_by_id: 'r-pa' }).saved;
  let b = plain(env.context.clubBoard(admin, { full: true }));
  assert.equal(b.total_slots, 3);
  assert.equal(b.families.by_slots.top.filter((f) => f.name === 'Evans')[0].slots, 3);
  assert.ok(b.students.by_slots.top.every((p) => !p.slots));
  // Edit: unassigned, more slots. Still one Matches row, now blank.
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, id, referred_by_id: '', slots: '5' }));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(plain(env.context.Db.readTable('Matches')).map((x) => x.credited_to_id), ['']);
  assert.equal(r.judges[0].referred_by, '');
  assert.deepEqual(r.totals, { judges: 1, slots: 5 });
  const gone = plain(env.context.judgeRemove(admin, id));
  assert.equal(gone.ok, true, gone.message);
  assert.deepEqual(gone.totals, { judges: 0, slots: 0 });
  assert.equal(gone.judges.length, 0);
  assert.equal(env.context.Db.readTable('RegisteredJudges')[0].active, 'FALSE'); // never deleted
  assert.match(env.context.judgeRemove(admin, id).message, /wasn.t found/);
});

test('judgeSave: a 0-slot judge counts as a registered judge, adds no slots, and shows on the referrer\u2019s hub', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, slots: '0' }));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.totals, { judges: 1, slots: 0 });
  assert.equal(r.judges[0].slots, 0);
  assert.equal(plain(env.context.clubBoard(admin, { full: true })).total_slots, 0);
  const hub = plain(env.context.hubData(admin, 'r-s1'));
  assert.deepEqual(hub.credit, { judges: 1, slots: 0, no_slots: [{ first_name: 'Maria', last_initial: 'L' }] });
  // Once the admin adds slots, the note goes away and the slots count.
  plain(env.context.judgeSave(admin, { ...ENTRY, id: r.saved, slots: '2' }));
  assert.deepEqual(plain(env.context.hubData(admin, 'r-s1')).credit, { judges: 1, slots: 2, no_slots: [] });
});

test('judgeSave: editing a judge whose referrer was made inactive keeps them credited', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const id = env.context.judgeSave(admin, { ...ENTRY, referred_by_id: 'r-pa' }).saved;
  env.context.Db.update('Roster', 'id', 'r-pa', { active: 'FALSE' });
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, id, referred_by_id: 'r-pa', slots: '4' }));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(plain(env.context.Db.readTable('Matches')).map((x) => x.credited_to_id), ['r-pa']);
  assert.equal(env.context.Db.readTable('RegisteredJudges')[0].referred_by_text, 'Pat Evans');
  // A different judge can't be newly credited to them.
  assert.match(env.context.judgeSave(admin, { ...ENTRY, referred_by_id: 'r-pa' }).message, /referred/);
});

test('judgesData and judgeSave: name-only rows (saved before setup added judge_type_id) get their type, retired ones too, and a save stores the id', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  Db.append('JudgeTypes', { id: 'jt-gone', label: 'Gone', active: 'FALSE', sort: '99' });
  Db.append('RegisteredJudges', { id: 'rj-a', first_name: 'Ada', last_name: 'Lovelace', judge_type: 'Community', slots: '2', active: 'TRUE' });
  Db.append('RegisteredJudges', { id: 'rj-b', first_name: 'Alan', last_name: 'Turing', judge_type: 'Gone', slots: '1', active: 'TRUE' });
  const admin = env.signIn('admin@example.com');
  const byId = (d) => Object.fromEntries(d.judges.map((j) => [j.id, j.judge_type_id]));
  assert.deepEqual(byId(plain(env.context.judgesData(admin))), { 'rj-a': 'jt-community', 'rj-b': 'jt-gone' });
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, id: 'rj-b', first_name: 'Alan', last_name: 'Turing', judge_type_id: 'jt-gone', referred_by_id: '', slots: '1' }));
  assert.equal(r.ok, true, r.message);
  assert.equal(Db.readTable('RegisteredJudges').filter((x) => x.id === 'rj-b')[0].judge_type_id, 'jt-gone');
});

test('judgesAssign: sets several at once, and writes nothing if any is refused', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const a = env.context.judgeSave(admin, { ...ENTRY, referred_by_id: '' }).saved;
  const b = env.context.judgeSave(admin, { ...ENTRY, first_name: 'Ben', email: '', referred_by_id: '' }).saved;
  assert.match(env.context.judgesAssign(admin, [{ id: a, referred_by_id: 'r-s1' }, { id: b, referred_by_id: 'r-admin' }]).message, /referred/);
  assert.deepEqual(plain(env.context.Db.readTable('Matches')).map((x) => x.credited_to_id), ['', '']);
  assert.match(env.context.judgesAssign(admin, []).message, /Nothing to save/);
  const r = plain(env.context.judgesAssign(admin, [{ id: a, referred_by_id: 'r-s1' }, { id: b, referred_by_id: 'r-s3' }]));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.judges.map((j) => j.referred_by).sort(), ['Robin S.', 'Sam Evans']);
  assert.equal(env.context.Db.readTable('RegisteredJudges').filter((j) => j.referred_by_text === 'Robin S.').length, 1);
});
