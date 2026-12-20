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

// ---- Registered asks: the daily refresh, Refresh now, and the check when an ask is logged ----
const inv = (id, credited, patch) => ({ id, first_name: 'Maria', last_name: 'Lopez', email: '', phone: '', status_id: 'st-asked', credited_to_id: credited, judge_type_id: 'jt-community', created_at: '2026-11-20T00:00:00Z', ...patch });

test('Judges.refreshPlan: a referred judge links that referrer’s ask; every matching ask is marked; who is credited never changes', () => {
  const rows = [{ id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', slots: '2', active: 'TRUE' }];
  const invites = [inv('i-other', 'r-s3'), inv('i-sam', 'r-s1', { first_name: 'M', email: 'MARIA@example.com' })];
  const p = Judges.refreshPlan(rows, [{ registered_judge_id: 'rj-1', invite_id: '', credited_to_id: 'r-s1', method: 'manual' }], invites, ROSTER);
  assert.deepEqual(p.marks, ['i-other', 'i-sam']); // Robin's ask (same name) is marked too, but not linked or credited
  assert.deepEqual(p.links, [{ judge_id: 'rj-1', invite_id: 'i-sam', credited_to_id: 'r-s1', auto: false }]);
  // Already linked: still marked (in case someone changed it), not linked again.
  const q = Judges.refreshPlan(rows, [{ registered_judge_id: 'rj-1', invite_id: 'i-sam', credited_to_id: 'r-s1', method: 'manual' }], invites, ROSTER);
  assert.deepEqual([q.marks, q.links], [['i-other', 'i-sam'], []]);
});

test('Judges.refreshPlan: an unassigned judge is credited only when every matching ask is from one family', () => {
  const rows = [{ id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', email: '', slots: '2', active: 'TRUE' },
    { id: 'rj-2', first_name: 'Nobody', last_name: 'Here', slots: '1', active: 'TRUE' },
    { id: 'rj-3', first_name: 'Gone', last_name: 'Judge', slots: '1', active: 'FALSE' }];
  const unassigned = [{ registered_judge_id: 'rj-1', invite_id: '', credited_to_id: '', method: 'manual' }];
  // A student and their parent both logged her: one family, credited to the earliest ask.
  const fam = [inv('i-late', 'r-s1', { created_at: '2026-11-25T00:00:00Z' }), inv('i-early', 'r-pa', { created_at: '2026-11-21T00:00:00Z' }), inv('i-gone', 'r-s1', { first_name: 'Gone', last_name: 'Judge' })];
  const p = Judges.refreshPlan(rows, unassigned, fam, ROSTER);
  assert.deepEqual(p.marks.sort(), ['i-early', 'i-late']); // i-gone matches only a removed judge
  assert.deepEqual(p.links, [{ judge_id: 'rj-1', invite_id: 'i-early', credited_to_id: 'r-pa', auto: true }]);
  // No Matches row at all counts as unassigned too.
  assert.equal(Judges.refreshPlan(rows, [], fam, ROSTER).links.length, 1);
  // Two families: both marked, credit left for an admin.
  assert.deepEqual(Judges.refreshPlan(rows, unassigned, [inv('a', 'r-s1'), inv('b', 'r-s3')], ROSTER), { marks: ['a', 'b'], links: [] });
  // An ask from someone who can't be credited (inactive) is marked but never credited.
  assert.deepEqual(Judges.refreshPlan(rows, unassigned, [inv('a', 'r-old')], ROSTER), { marks: ['a'], links: [] });
  // only: limits the judges looked at.
  assert.deepEqual(Judges.refreshPlan(rows, unassigned, fam, ROSTER, { 'rj-2': true }), { marks: [], links: [] });
});

test('Judges.list: linked and auto flags for the “not linked to an ask” filter', () => {
  const rows = [{ id: 'rj-1', first_name: 'A', last_name: 'A', slots: '1', active: 'TRUE' }, { id: 'rj-2', first_name: 'B', last_name: 'B', slots: '1', active: 'TRUE' },
    { id: 'rj-3', first_name: 'C', last_name: 'C', slots: '1', active: 'TRUE' }];
  const m = [{ registered_judge_id: 'rj-1', invite_id: 'i-1', credited_to_id: 'r-s1', method: 'auto' }, { registered_judge_id: 'rj-2', invite_id: '', credited_to_id: 'r-s1', method: 'manual' }];
  assert.deepEqual(Judges.list(rows, m, ROSTER, TYPES).map((j) => [j.id, j.linked, j.auto]), [['rj-1', true, true], ['rj-2', false, false], ['rj-3', false, false]]);
});

test('judgesRefresh: admins only; marks asks Registered, credits an unassigned judge, keeps hand-set referrers, and records the time', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.judgesRefresh(env.signIn('parent@example.com')).message, /Only an admin/);
  assert.equal(plain(env.context.judgesData(admin)).refreshed_at, '');
  Db.append('RegisteredJudges', { id: 'rj-a', first_name: 'Maria', last_name: 'Lopez', email: '', slots: '2', active: 'TRUE' }); // unassigned, no Matches row
  Db.append('RegisteredJudges', { id: 'rj-b', first_name: 'Ben', last_name: 'Ng', email: 'ben@example.com', slots: '1', active: 'TRUE' });
  Db.append('Matches', { registered_judge_id: 'rj-b', invite_id: '', credited_to_id: 'r-s3', method: 'manual', decided_by_id: 'r-admin', decided_at: 'x' });
  Db.append('Invites', inv('i-sam', 'r-s1')); // matches Maria
  Db.append('Invites', inv('i-ben', 'r-s1', { first_name: 'Ben', last_name: 'Ng', email: 'ben@example.com' })); // Ben is Robin's by hand: untouched
  const r = plain(env.context.judgesRefresh(admin));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.refresh, { marked: 2, linked: 1, credited: 1 });
  assert.equal(r.refreshed_at, '2026-11-30T18:00:00.000Z');
  const status = Object.fromEntries(Db.readTable('Invites').map((x) => [x.id, x.status_id]));
  assert.deepEqual(status, { 'i-sam': 'st-registered', 'i-ben': 'st-registered' }); // Ben registered; his credit stays Robin's
  const m = plain(Db.readTable('Matches')).map((x) => [x.registered_judge_id, x.invite_id, x.credited_to_id, x.method]);
  assert.deepEqual(m.sort(), [['rj-a', 'i-sam', 'r-s1', 'auto'], ['rj-b', '', 'r-s3', 'manual']]);
  assert.equal(r.judges.filter((j) => j.id === 'rj-a')[0].referred_by, 'Sam Evans');
  assert.equal(Db.readTable('RegisteredJudges').filter((x) => x.id === 'rj-a')[0].referred_by_text, 'Sam Evans');
  assert.doesNotMatch(JSON.stringify(Db.readTable('AuditLog')), /Maria|Lopez|ben@/);
  // Sam's hub: Maria is in Registered and her slots count.
  const hub = plain(env.context.hubData(admin, 'r-s1'));
  assert.deepEqual(hub.hub.people.filter((p) => p.stage === 'registered').map((p) => p.id), ['i-sam', 'i-ben']);
  assert.equal(hub.credit.slots, 2);
  assert.deepEqual(hub.credit_notes, { 'i-ben': 'other' }); // Ben: “credited to another family”, never who
  // Running again changes nothing and never un-marks.
  assert.deepEqual(plain(env.context.judgesRefresh(admin)).refresh, { marked: 0, linked: 0, credited: 0 });
  assert.equal(env.lock.held, false);
});

test('dailyRegisteredRefresh: needs a trigger event, runs at most once in 20 hours, and returns no data', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  Db.append('RegisteredJudges', { id: 'rj-a', first_name: 'Maria', last_name: 'Lopez', slots: '2', active: 'TRUE' });
  Db.append('Invites', inv('i-sam', 'r-s1'));
  assert.deepEqual(plain(env.context.dailyRegisteredRefresh()), { ok: false });
  assert.deepEqual(plain(env.context.dailyRegisteredRefresh({ triggerUid: 5 })), { ok: false });
  assert.equal(Db.readTable('Invites')[0].status_id, 'st-asked');
  assert.deepEqual(plain(env.context.dailyRegisteredRefresh({ triggerUid: 't-1' })), { ok: true });
  assert.equal(Db.readTable('Invites')[0].status_id, 'st-registered');
  Db.update('Invites', 'id', 'i-sam', { status_id: 'st-asked' }); // a run 1 hour later is skipped
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 19, 0, 0);
  assert.deepEqual(plain(env.context.dailyRegisteredRefresh({ triggerUid: 't-1' })), { ok: true, skipped: true });
  assert.equal(Db.readTable('Invites')[0].status_id, 'st-asked');
  env.context.authNow_ = () => Date.UTC(2026, 11, 1, 17, 0, 0); // the next morning
  assert.deepEqual(plain(env.context.dailyRegisteredRefresh({ triggerUid: 't-1' })), { ok: true });
  assert.equal(Db.readTable('Invites')[0].status_id, 'st-registered');
});

test('judgeSave: a new unassigned judge is matched to asks at once; an edit to Unassigned is not re-credited', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  Db.append('Invites', inv('i-sam', 'r-s1', { email: 'maria@example.com' }));
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, referred_by_id: '' }));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.judges[0].referred_by, 'Sam Evans');
  assert.equal(r.judges[0].auto, true);
  assert.equal(Db.readTable('Invites')[0].status_id, 'st-registered');
  const e = plain(env.context.judgeSave(admin, { ...ENTRY, id: r.saved, referred_by_id: '' }));
  assert.equal(e.judges[0].referred_by, '');
});

const ASK = { first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', phone: '', relationship_id: '', judge_type_id: 'jt-community', method_id: '', status_id: 'st-asked', contact_date: '2026-11-30', notes: '' };
function askLookups(env) {
  const pickId = (t) => env.context.Db.readTable(t).filter((x) => String(x.active).toUpperCase() !== 'FALSE')[0].id;
  return { ...ASK, relationship_id: pickId('Relationships'), method_id: pickId('ContactMethods') };
}

test('logInvite: someone already registered (unassigned, or credited to this recruiter) saves as Registered', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  env.context.judgeSave(admin, { ...ENTRY, referred_by_id: '' }); // nobody logged her yet: stays unassigned
  assert.deepEqual(plain(Db.readTable('Matches')).map((x) => x.credited_to_id), ['']);
  const parent = env.signIn('parent@example.com');
  const r = plain(env.context.logInvite(parent, 'r-s1', askLookups(env)));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.already_registered, true);
  assert.equal(r.hub.people[0].stage, 'registered');
  assert.deepEqual(plain(Db.readTable('Matches')).map((x) => [x.credited_to_id, x.method]), [['r-s1', 'auto']]);
  assert.equal(r.credit.slots, 3);
  // A plain ask (no judge) saves as picked.
  const n = plain(env.context.logInvite(parent, 'r-s1', { ...askLookups(env), first_name: 'Nina', email: 'nina@example.com' }));
  assert.equal(n.already_registered, false);
});

test('logInvite: a judge credited to another family: the ask shows Registered, the credit stays, and the recruiter never hears who', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  env.context.judgeSave(admin, { ...ENTRY, referred_by_id: 'r-s3' });
  const r = plain(env.context.logInvite(env.signIn('parent@example.com'), 'r-s1', askLookups(env), true));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.already_registered, true);
  assert.equal(r.hub.people[0].stage, 'registered');
  assert.deepEqual(r.credit_notes, { [r.saved]: 'other' });
  assert.deepEqual(r.credit, { judges: 0, slots: 0, no_slots: [] });
  assert.deepEqual(plain(Db.readTable('Matches')).map((x) => x.credited_to_id), ['r-s3']);
  assert.doesNotMatch(JSON.stringify(r), /Robin/);
});

test('Judges.creditNotes: “other” for another family, “undecided” for no one yet, nothing for this family', () => {
  const rows = [{ id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', slots: '1', active: 'TRUE' }, { id: 'rj-2', first_name: 'Ben', last_name: 'Ng', slots: '1', active: 'TRUE' },
    { id: 'rj-3', first_name: 'Cy', last_name: 'Fam', slots: '1', active: 'TRUE' }];
  const m = [{ registered_judge_id: 'rj-1', credited_to_id: 'r-s3' }, { registered_judge_id: 'rj-3', credited_to_id: 'r-pa' }];
  const reg = { status_id: 'st-registered' };
  const mine = [inv('i-1', 'r-s1', reg), inv('i-2', 'r-s1', { ...reg, first_name: 'Ben', last_name: 'Ng' }), inv('i-3', 'r-s1', { ...reg, first_name: 'Cy', last_name: 'Fam' }),
    inv('i-4', 'r-s1', { ...reg, first_name: 'No', last_name: 'Judge' }), inv('i-5', 'r-s1', { first_name: 'Ben', last_name: 'Ng' })];
  const statuses = [{ id: 'st-asked', stage: 'asked' }, { id: 'st-registered', stage: ' Registered ' }];
  // Cy: credited to Sam's parent. i-5 matches Ben but is only Asked, so it gets no note (Gemini review, PR 75).
  assert.deepEqual(plain(Judges.creditNotes(mine, rows, m, ROSTER, 'r-s1', statuses)), { 'i-1': 'other', 'i-2': 'undecided' });
  assert.deepEqual(plain(Judges.creditNotes(mine, rows, m, ROSTER, 'r-s1')), {}); // no statuses: nothing is Registered
});

test('Judges.slotCounts: slots for Registered asks on the list (0 kept, matches added up), nothing otherwise', () => {
  const rows = [{ id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', slots: '3', active: 'TRUE' }, { id: 'rj-2', first_name: 'Ben', last_name: 'Ng', slots: '0', active: 'TRUE' },
    { id: 'rj-3', first_name: 'Cy', last_name: 'Fam', slots: '2', active: 'FALSE' }, { id: 'rj-4', first_name: 'Di', last_name: 'Two', slots: '1', active: 'TRUE' },
    { id: 'rj-5', first_name: 'Di', last_name: 'Two', slots: 'x', active: 'TRUE' }, { id: 'rj-6', first_name: 'Di', last_name: 'Two', slots: '2', active: 'TRUE' }];
  const reg = { status_id: 'st-registered' };
  const mine = [inv('i-1', 'r-s1', reg), inv('i-2', 'r-s1', { ...reg, first_name: 'Ben', last_name: 'Ng' }),
    inv('i-3', 'r-s1', { ...reg, first_name: 'Cy', last_name: 'Fam' }), inv('i-4', 'r-s1', { ...reg, first_name: 'No', last_name: 'Judge' }),
    inv('i-5', 'r-s1', { first_name: 'Ben', last_name: 'Ng' }), inv('i-6', 'r-s1', { ...reg, first_name: 'Di', last_name: 'Two' })];
  const statuses = [{ id: 'st-asked', stage: 'asked' }, { id: 'st-registered', stage: ' Registered ' }];
  // i-3: judge removed; i-4: not on the list; i-5: only Asked. None get a slot line (Owner, Dec 11).
  assert.deepEqual(plain(Judges.slotCounts(mine, rows, statuses)), { 'i-1': 3, 'i-2': 0, 'i-6': 3 });
  assert.deepEqual(plain(Judges.slotCounts(mine, rows)), {}); // no statuses: nothing is Registered
  // Gemini review, PR 78: a close match an admin linked in Needs review (Bob vs Robert) counts too.
  const bob = [inv('i-7', 'r-s1', { ...reg, first_name: 'Bob', last_name: 'Miller' })];
  const robert = [{ id: 'rj-7', first_name: 'Robert', last_name: 'Miller', slots: '0', active: 'TRUE' }];
  assert.deepEqual(plain(Judges.slotCounts(bob, robert, statuses)), {});
  assert.deepEqual(plain(Judges.slotCounts(bob, robert, statuses, [{ registered_judge_id: 'rj-7', invite_id: 'i-7', credited_to_id: 'r-s1' }])), { 'i-7': 0 });
});

test('hubData: slot counts reach the recruiter for a judge credited to another family, with no name', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  env.context.judgeSave(admin, { ...ENTRY, referred_by_id: 'r-s3', slots: '0' });
  const r = plain(env.context.logInvite(env.signIn('parent@example.com'), 'r-s1', askLookups(env), true));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.slot_counts, { [r.saved]: 0 });
  assert.doesNotMatch(JSON.stringify(r), /Robin/);
});

// Gemini review, PR 75.
test('dailyRegisteredRefresh: Refresh now never uses up the trigger’s 20-hour limit', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  plain(env.context.judgesRefresh(admin)); // 12 PM
  Db.append('RegisteredJudges', { id: 'rj-a', first_name: 'Maria', last_name: 'Lopez', slots: '2', active: 'TRUE' });
  Db.append('Invites', inv('i-sam', 'r-s1'));
  env.context.authNow_ = () => Date.UTC(2026, 11, 1, 11, 30, 0); // 5:30 AM Central the next morning
  assert.deepEqual(plain(env.context.dailyRegisteredRefresh({ triggerUid: 't-1' })), { ok: true });
  assert.equal(Db.readTable('Invites')[0].status_id, 'st-registered');
  assert.equal(plain(env.context.judgesData(admin)).refreshed_at, '2026-12-01T11:30:00.000Z');
});

test('dailyRegisteredRefresh: the 20-hour limit is checked and recorded under the lock', () => {
  const env = setupEnv();
  const seen = [];
  const PS = env.context.PropertiesService, realGet = PS.getScriptProperties;
  PS.getScriptProperties = () => { const p = realGet(); const set = p.setProperty; p.setProperty = (k, v) => { seen.push([k, env.lock.held]); return set(k, v); }; return p; };
  env.context.dailyRegisteredRefresh({ triggerUid: 't-1' });
  assert.deepEqual(seen.filter((x) => /^REGISTERED_/.test(x[0])), [['REGISTERED_REFRESH_AT', true], ['REGISTERED_TRIGGER_AT', true]]);
});

test('judgesRefresh: an admin demoted while waiting for the lock is refused and nothing is written', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  Db.append('RegisteredJudges', { id: 'rj-a', first_name: 'Maria', last_name: 'Lopez', slots: '2', active: 'TRUE' });
  Db.append('Invites', inv('i-sam', 'r-s1'));
  const realLock = Db.withLock;
  let demoted = false;
  Db.withLock = (fn) => {
    if (!demoted) { demoted = true; realLock(() => Db.update('Roster', 'id', 'r-admin', { role: 'parent' })); }
    return realLock(fn);
  };
  assert.match(env.context.judgesRefresh(admin).message, /Only an admin/);
  assert.equal(Db.readTable('Invites')[0].status_id, 'st-asked');
  assert.equal(env.context.PropertiesService.getScriptProperties().getProperty('REGISTERED_REFRESH_AT'), null);
});

test('judgeSave: a spaces-only id is a new judge (matched at once, audited as added)', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  Db.append('Invites', inv('i-sam', 'r-s1', { email: 'maria@example.com' }));
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, id: '   ', referred_by_id: '' }));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.judges[0].referred_by, 'Sam Evans');
  assert.match(Db.readTable('AuditLog').filter((a) => a.action === 'judge_save')[0].summary, /^Added/);
});

// ---- PR B: Needs review (conflicts, more than one family, close matches) ----
test('Judges.samePerson and nearPerson: a full-name match with a different email is only close; nicknames and initials are close', () => {
  const j = { first_name: 'Robert', last_name: 'Smith', email: 'rob@example.com', phone: '' };
  assert.equal(Judges.samePerson(j, { first_name: 'robert', last_name: 'SMITH', email: '' }), true);
  assert.equal(Judges.samePerson(j, { first_name: 'Robert', last_name: 'Smith', email: 'other@example.com' }), false);
  assert.equal(Judges.nearPerson(j, { first_name: 'Robert', last_name: 'Smith', email: 'other@example.com' }), true);
  assert.equal(Judges.samePerson({ first_name: 'A', last_name: 'B', phone: '555-010-1111' }, { first_name: 'A', last_name: 'B', phone: '555-010-2222' }), false);
  for (const first of ['Bob', 'R', 'Rob', 'Roberto']) assert.equal(Judges.nearPerson(j, { first_name: first, last_name: 'Smith' }), true, first);
  for (const [first, last] of [['Alice', 'Smith'], ['Robert', 'Smyth']]) assert.equal(Judges.nearPerson(j, { first_name: first, last_name: last }), false, first + last);
  assert.equal(Judges.nearPerson(j, { first_name: 'Robert', last_name: 'Smith' }), false); // exact, not close
});

test('Judges.reviewItems: conflict, families, and close; kept choices drop out until the asks change', () => {
  const rows = [
    { id: 'rj-c', first_name: 'Cara', last_name: 'Cole', slots: '1', active: 'TRUE' }, // credited to Sam, only Robin logged her
    { id: 'rj-f', first_name: 'Finn', last_name: 'Fox', slots: '1', active: 'TRUE' }, // unassigned, two families
    { id: 'rj-n', first_name: 'Robert', last_name: 'Nash', slots: '1', active: 'TRUE' }, // unassigned, Sam logged "Bob Nash"
    { id: 'rj-ok', first_name: 'Olga', last_name: 'Ok', slots: '1', active: 'TRUE' }, // credited to Sam, Sam logged her: fine
  ];
  const m = [{ registered_judge_id: 'rj-c', credited_to_id: 'r-s1' }, { registered_judge_id: 'rj-ok', credited_to_id: 'r-s1' }];
  const invites = [inv('i-c', 'r-s3', { first_name: 'Cara', last_name: 'Cole' }), inv('i-f1', 'r-s1', { first_name: 'Finn', last_name: 'Fox' }),
    inv('i-f2', 'r-s3', { first_name: 'Finn', last_name: 'Fox' }), inv('i-n', 'r-s1', { first_name: 'Bob', last_name: 'Nash' }),
    inv('i-ok', 'r-pa', { first_name: 'Olga', last_name: 'Ok' }), inv('i-ok2', 'r-s3', { first_name: 'Olga', last_name: 'Ok' })];
  const items = Judges.reviewItems(rows, m, invites, ROSTER);
  assert.deepEqual(items.map((x) => [x.judge_id, x.kind, x.invite_ids]), [['rj-c', 'conflict', ['i-c']], ['rj-f', 'families', ['i-f1', 'i-f2']], ['rj-n', 'close', ['i-n']]]);
  // Keep as is: gone, until another ask matches.
  const kept = { 'rj-f': items[1].key };
  assert.equal(Judges.reviewItems(rows, m, invites, ROSTER, kept).some((x) => x.judge_id === 'rj-f'), false);
  const more = invites.concat([inv('i-f3', 'r-pa', { first_name: 'Finn', last_name: 'Fox' })]);
  assert.deepEqual(Judges.reviewItems(rows, m, more, ROSTER, kept).filter((x) => x.judge_id === 'rj-f')[0].invite_ids, ['i-f1', 'i-f2', 'i-f3']);
});

test('judgeReview: Use this match credits whoever logged the ask and marks it Registered; Keep as is is remembered', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.judgeReview(env.signIn('parent@example.com'), {}).message, /Only an admin/);
  Db.append('RegisteredJudges', { id: 'rj-n', first_name: 'Robert', last_name: 'Nash', slots: '2', active: 'TRUE' });
  Db.append('RegisteredJudges', { id: 'rj-f', first_name: 'Finn', last_name: 'Fox', slots: '1', active: 'TRUE' });
  Db.append('Invites', inv('i-n', 'r-s1', { first_name: 'Bob', last_name: 'Nash', email: 'bob@example.com' }));
  Db.append('Invites', inv('i-f1', 'r-s1', { first_name: 'Finn', last_name: 'Fox' }));
  Db.append('Invites', inv('i-f2', 'r-s3', { first_name: 'Finn', last_name: 'Fox' }));
  let d = plain(env.context.judgesData(admin));
  assert.deepEqual(d.review.map((x) => [x.judge_id, x.kind]), [['rj-n', 'close'], ['rj-f', 'families']]);
  assert.deepEqual(d.review[0].asks[0], { invite_id: 'i-n', first_name: 'Bob', last_name: 'Nash', email: 'bob@example.com', phone: '', credited_to_id: 'r-s1', credited_to: 'Sam Evans' });
  // A stale key or an ask that isn't one of the item's is refused.
  assert.match(env.context.judgeReview(admin, { judge_id: 'rj-n', key: 'close:x', action: 'use', invite_id: 'i-n' }).message, /changed/);
  assert.match(env.context.judgeReview(admin, { judge_id: 'rj-n', key: d.review[0].key, action: 'use', invite_id: 'i-f1' }).message, /Pick one/);
  const r = plain(env.context.judgeReview(admin, { judge_id: 'rj-n', key: d.review[0].key, action: 'use', invite_id: 'i-n' }));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.judges.filter((j) => j.id === 'rj-n')[0].referred_by, 'Sam Evans');
  assert.equal(Db.readTable('Invites').filter((x) => x.id === 'i-n')[0].status_id, 'st-registered');
  assert.deepEqual(plain(Db.readTable('Matches')).map((x) => [x.registered_judge_id, x.invite_id, x.credited_to_id, x.method]), [['rj-n', 'i-n', 'r-s1', 'manual']]);
  const k = plain(env.context.judgeReview(admin, { judge_id: 'rj-f', key: r.review[0].key, action: 'keep' }));
  assert.equal(k.ok, true, k.message);
  assert.deepEqual(k.review, []);
  // The daily refresh doesn't touch the kept judge's credit (two families anyway) and the box stays empty.
  d = plain(env.context.judgesRefresh(admin));
  assert.deepEqual(d.review, []);
  assert.doesNotMatch(JSON.stringify(Db.readTable('AuditLog')), /Nash|Fox|bob@/);
});

test('judgeSave and judgesAssign: setting a judge to Unassigned isn’t undone by the refresh until new asks match', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  Db.append('Invites', inv('i-sam', 'r-s1', { email: 'maria@example.com' }));
  const id = env.context.judgeSave(admin, { ...ENTRY, referred_by_id: '' }).saved; // new: credited to Sam at once
  assert.equal(plain(env.context.judgesData(admin)).judges[0].referred_by, 'Sam Evans');
  plain(env.context.judgeSave(admin, { ...ENTRY, id, referred_by_id: '' })); // the admin says: Unassigned
  assert.equal(plain(env.context.judgesRefresh(admin)).judges[0].referred_by, '');
  // judgesAssign the same way.
  plain(env.context.judgesAssign(admin, [{ id, referred_by_id: 'r-s1' }]));
  plain(env.context.judgesAssign(admin, [{ id, referred_by_id: '' }]));
  assert.equal(plain(env.context.judgesRefresh(admin)).judges[0].referred_by, '');
  // A new ask from the same family changes the asks, so the refresh credits again.
  Db.append('Invites', inv('i-pa', 'r-pa', { email: 'maria@example.com', created_at: '2026-11-25T00:00:00Z' }));
  assert.equal(plain(env.context.judgesRefresh(admin)).judges[0].referred_by, 'Sam Evans');
});

test('dailyRegisteredRefresh: a run that fails can be tried again (the limit is recorded only after it went through)', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const real = Db.readTable;
  Db.readTable = (n) => { if (n === 'Invites') throw new Error('Sheets hiccup'); return real(n); };
  assert.equal(plain(env.context.dailyRegisteredRefresh({ triggerUid: 't-1' })).ok, false);
  assert.equal(env.context.PropertiesService.getScriptProperties().getProperty('REGISTERED_TRIGGER_AT'), null);
  Db.readTable = real;
  assert.deepEqual(plain(env.context.dailyRegisteredRefresh({ triggerUid: 't-1' })), { ok: true });
});

// Gemini review, PR 76.
test('judgeSave: editing a judge after a close match was credited keeps the link (no new Needs review item)', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  Db.append('Invites', inv('i-n', 'r-s1', { first_name: 'Bob', last_name: 'Nash' }));
  const id = env.context.judgeSave(admin, { ...ENTRY, first_name: 'Robert', last_name: 'Nash', email: '', referred_by_id: '', slots: '0' }).saved;
  const d = plain(env.context.judgesData(admin));
  plain(env.context.judgeReview(admin, { judge_id: id, key: d.review[0].key, action: 'use', invite_id: 'i-n' }));
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, id, first_name: 'Robert', last_name: 'Nash', email: '', referred_by_id: 'r-s1', slots: '2' }));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.review, []);
  assert.equal(Db.readTable('Matches')[0].invite_id, 'i-n');
});

test('judgeSave: a slots edit never clears Keep as is, and a kept Unassigned stays kept', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  Db.append('Invites', inv('i-f1', 'r-s1', { first_name: 'Finn', last_name: 'Fox' }));
  Db.append('Invites', inv('i-f2', 'r-s3', { first_name: 'Finn', last_name: 'Fox' }));
  Db.append('Invites', inv('i-c', 'r-s3', { first_name: 'Cara', last_name: 'Cole' }));
  const f = env.context.judgeSave(admin, { ...ENTRY, first_name: 'Finn', last_name: 'Fox', email: '', referred_by_id: '', slots: '1' }).saved;
  const c = env.context.judgeSave(admin, { ...ENTRY, first_name: 'Cara', last_name: 'Cole', email: '', referred_by_id: 'r-s1', slots: '0' }).saved;
  const d = plain(env.context.judgesData(admin));
  assert.deepEqual(d.review.map((x) => x.kind).sort(), ['conflict', 'families']);
  d.review.forEach((it) => plain(env.context.judgeReview(admin, { judge_id: it.judge_id, key: it.key, action: 'keep' })));
  plain(env.context.judgeSave(admin, { ...ENTRY, id: f, first_name: 'Finn', last_name: 'Fox', email: '', referred_by_id: '', slots: '3' }));
  const r = plain(env.context.judgeSave(admin, { ...ENTRY, id: c, first_name: 'Cara', last_name: 'Cole', email: '', referred_by_id: 'r-s1', slots: '2' }));
  assert.deepEqual(r.review, []);
});

test('judgeSave: an edit that keeps the referrer keeps when the credit was decided; a new referrer gets a new time (Dec 13 2026)', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const id = env.context.judgeSave(admin, { ...ENTRY, referred_by_id: 'r-pa' }).saved;
  env.context.Db.update('Matches', 'registered_judge_id', id, { decided_at: '2026-11-02T12:00:00.000Z' }, { all: true });
  assert.equal(plain(env.context.judgeSave(admin, { ...ENTRY, id, referred_by_id: 'r-pa', slots: '5' })).ok, true);
  assert.equal(plain(env.context.Db.readTable('Matches'))[0].decided_at, '2026-11-02T12:00:00.000Z');
  const other = ROSTER.filter((p) => p.role === 'student')[0].id;
  assert.equal(plain(env.context.judgeSave(admin, { ...ENTRY, id, referred_by_id: other })).ok, true);
  assert.notEqual(plain(env.context.Db.readTable('Matches'))[0].decided_at, '2026-11-02T12:00:00.000Z');
});

// Speed (Dec 20 2026): matching looks invites up by email, phone, and last name instead of checking each one against
// every judge. The lookup must never miss a same-person or close match, and must keep the invites' order.
test('Judges.candidates: every samePerson or nearPerson invite is found, in the invites\u2019 order', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const FIRST = ['Robert', 'Bob', 'Kate', 'Katelyn', 'Katherine', 'Jim', 'James', 'Ann', 'Zoë', 'A', ''];
  const LAST = ['Smith', ' smith', 'Jones', "O'Brien", 'OBrien', 'García', 'Lee', ''];
  const person = () => ({
    first_name: pick(FIRST), last_name: pick(LAST),
    email: rnd() < 0.5 ? pick(['a@example.com', ' A@Example.com', 'b@example.com', 'not-an-email', '']) : '',
    phone: rnd() < 0.5 ? pick(['555-0100', '(555) 0100', '555 0101', '12345', '218-555-0100']) : '',
  });
  for (let trial = 0; trial < 200; trial++) {
    const invites = Array.from({ length: 30 }, (_, i) => ({ id: 'i' + i, ...person() }));
    if (trial % 4 === 0) invites.splice(5, 0, null); // a damaged row
    const find = Judges.candidates(invites);
    for (let j = 0; j < 10; j++) {
      const judge = person();
      const want = invites.filter((x) => Judges.samePerson(judge, x) || Judges.nearPerson(judge, x));
      const got = find(judge);
      assert.ok(want.every((x) => got.includes(x)), 'no match is missed');
      assert.deepEqual(got.map((x) => invites.indexOf(x)), got.map((x) => invites.indexOf(x)).slice().sort((a, b) => a - b), 'in order');
    }
  }
  assert.deepEqual(Judges.candidates([])({ email: 'a@example.com' }), []);
  assert.deepEqual(Judges.candidates(null)(null), []);
});

// S5 (speed review, Dec 20 2026): Refresh now and Save all send their writes together, a few per tab.
test('judgesRefresh and judgesAssign: 20 judges are written in a handful of sheet writes, with the same result', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const admin = env.signIn('admin@example.com');
  const judges = [], asks = [];
  for (let i = 0; i < 20; i++) {
    judges.push({ id: 'rj-' + i, first_name: 'Judge' + i, last_name: 'Ng', email: `j${i}@example.com`, slots: '1', active: 'TRUE' });
    asks.push(inv('i-' + i, i % 2 ? 'r-s1' : 'r-s3', { first_name: 'Judge' + i, last_name: 'Ng', email: `j${i}@example.com` }));
    asks.push(inv('i-other' + i, 'r-s1', { first_name: 'Other' + i, last_name: 'Ng', email: `o${i}@example.com` }));
  }
  Db.appendRows('RegisteredJudges', judges);
  Db.appendRows('Invites', asks);
  const sh = env.spreadsheet.getSheetByName('Invites');
  const protos = [sh.getRange(1, 1).constructor.prototype, sh.getRangeList([]).constructor.prototype];
  const count = (fn) => {
    let n = 0; const saved = [];
    protos.forEach((P) => ['setValues', 'setValue'].forEach((k) => { const f = P[k]; saved.push([P, k, f]); P[k] = function () { n++; return f.apply(this, arguments); }; }));
    try { return [plain(fn()), n]; } finally { saved.forEach(([P, k, f]) => { P[k] = f; }); }
  };
  const [r, refreshWrites] = count(() => env.context.judgesRefresh(admin));
  assert.deepEqual(r.refresh, { marked: 20, linked: 20, credited: 20 });
  assert.ok(refreshWrites <= 8, `Refresh now: ${refreshWrites} writes`);
  const status = Object.fromEntries(Db.readTable('Invites').map((x) => [x.id, x.status_id]));
  for (let i = 0; i < 20; i++) { assert.equal(status['i-' + i], 'st-registered'); assert.equal(status['i-other' + i], 'st-asked'); }
  assert.equal(Db.readTable('Matches').filter((m) => m.method === 'auto' && m.invite_id.startsWith('i-')).length, 20);
  assert.equal(Db.readTable('RegisteredJudges').filter((j) => j.referred_by_text === 'Sam Evans').length, 10);
  // Save all: every judge to Robin's family.
  const [a, assignWrites] = count(() => env.context.judgesAssign(admin, judges.map((j) => ({ id: j.id, referred_by_id: 'r-s3' }))));
  assert.equal(a.ok, true, a.message);
  assert.ok(assignWrites <= 8, `Save all: ${assignWrites} writes`);
  assert.equal(Db.readTable('RegisteredJudges').filter((j) => j.referred_by_text === 'Robin S.').length, 20);
  assert.deepEqual([...new Set(Db.readTable('Matches').map((m) => m.credited_to_id))], ['r-s3']); // Robin's already: kept as auto
  assert.equal(env.lock.held, false);
});

// Review of PR 102: Save all changes "Keep as is" choices only once its sheet writes went through.
test('judgesAssign: if the sheet write fails, a kept Unassigned choice stays kept', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const id = env.context.judgeSave(admin, { ...ENTRY, referred_by_id: '' }).saved;
  env.props.set('UNASSIGNED_KEEP_' + id, 'auto:i-kept');
  const sh = env.spreadsheet.getSheetByName('RegisteredJudges');
  const protos = [sh.getRange(1, 1).constructor.prototype, sh.getRangeList([]).constructor.prototype];
  const saved = protos.map((P) => [P, P.setValues, P.setValue]);
  protos.forEach((P) => { P.setValues = () => { throw new Error('Sheets error'); }; P.setValue = P.setValues; });
  try {
    assert.throws(() => env.context.JudgesApi.judgesAssign(admin, [{ id, referred_by_id: 'r-s1' }]), /Sheets error/);
  } finally { saved.forEach(([P, a, b]) => { P.setValues = a; P.setValue = b; }); }
  assert.equal(env.props.get('UNASSIGNED_KEEP_' + id), 'auto:i-kept');
  assert.equal(env.lock.held, false);
  // When it goes through, the choice is dropped (the judge has a referrer now).
  assert.equal(plain(env.context.judgesAssign(admin, [{ id, referred_by_id: 'r-s1' }])).ok, true);
  assert.equal(env.props.get('UNASSIGNED_KEEP_' + id), undefined);
});
