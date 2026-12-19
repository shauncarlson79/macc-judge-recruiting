'use strict';
// Tests for sign-in (src/server/auth.js), role rules (src/shared/access.js), and the email switch.
// Everything runs against the in-memory fake; all people and addresses are made up (example.com).
const test = require('node:test');
const assert = require('node:assert/strict');
const Access = require('../src/shared/access.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));

// A synthetic roster: one admin, two families, one inactive person.
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'Parent.A@Example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-s1', email: '', first_name: 'Sam', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-s2', email: 'sky@example.com', first_name: 'Sky', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-s3', email: 'robin@example.com', first_name: 'Robin', last_initial: 'S', role: 'student', family_id: 'fam-b', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-old', email: 'gone@example.com', first_name: 'Gale', last_initial: 'G', role: 'parent', family_id: 'fam-c', is_student: 'FALSE', active: 'FALSE' },
];

function setupEnv({ mailMode = 'live' } = {}) {
  const env = createEnv();
  env.runSetup();
  if (mailMode) env.props.set('MAIL_MODE', mailMode);
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  let now = Date.UTC(2026, 11, 1, 15, 0, 0);
  env.context.authNow_ = () => now;
  env.advance = (ms) => { now += ms; };
  env.lastCode = () => {
    const body = env.mail[env.mail.length - 1].body;
    return body.match(/code is (\d{6})/)[1];
  };
  return env;
}

test('Access: emails are matched without regard to case or spaces', () => {
  assert.equal(Access.normalizeEmail('  Parent.A@Example.com '), 'parent.a@example.com');
  assert.equal(Access.normalizeEmail('not an email'), '');
  assert.equal(Access.normalizeEmail('<script>@x.y'), '');
});

test('Access: who each role may act for', () => {
  const ids = (me) => Access.actorsFor(me, ROSTER).map((a) => a.id);
  assert.deepEqual(ids(ROSTER[0]), ['r-admin', 'r-pa', 'r-s1', 'r-s2', 'r-s3']); // admin: self + active students and parents
  assert.deepEqual(ids(ROSTER[1]), ['r-pa', 'r-s1', 'r-s2']); // parent: self + own family's students
  assert.deepEqual(ids(ROSTER[4]), ['r-s3']); // student: self only
  assert.deepEqual(ids(ROSTER[5]), []); // inactive: nobody
  assert.deepEqual(ids({ ...ROSTER[1], role: 'coach' }), []); // unknown role: nobody
  assert.equal(Access.canActFor(ROSTER[1], ROSTER, 'r-s3'), false); // another family's student
  assert.equal(Access.canActFor(ROSTER[0], ROSTER, 'r-pa'), true); // admin "Recruit as" a parent
  assert.equal(Access.canActFor(ROSTER[0], ROSTER, 'r-old'), false); // never an inactive parent
  assert.equal(Access.canActFor(ROSTER[1], ROSTER, 'r-admin'), false); // a parent can't act for an admin
  assert.deepEqual(ids({ ...ROSTER[0], id: 'r-admin2' }).filter((id) => id === 'r-admin'), []); // never another admin
  // An admin row left marked as a student (promoted by hand) is still never acted for.
  const promoted = ROSTER.concat([{ ...ROSTER[4], id: 'r-promoted', role: 'admin', email: 'promoted@example.com' }]);
  assert.equal(Access.canActFor(ROSTER[0], promoted, 'r-promoted'), false);
  assert.ok(!JSON.stringify(Access.actorsFor(ROSTER[0], ROSTER)).includes('@')); // never emails
});

test('Access.actorsFor: every signed-in role gets full last names (RFC #67), trimmed, never emails or phones', () => {
  const last = { 'r-admin': 'Adams', 'r-pa': 'Evans', 'r-s1': 'Evans', 'r-s2': ' Evans ', 'r-s3': '' };
  const roster = ROSTER.map((r) => ({ ...r, last_name: last[r.id], phone: '218-555-0100' }));
  assert.deepEqual(Access.actorsFor(roster[0], roster).map((a) => [a.id, a.last_name]),
    [['r-admin', 'Adams'], ['r-pa', 'Evans'], ['r-s1', 'Evans'], ['r-s2', 'Evans'], ['r-s3', '']]); // blank stays blank
  assert.deepEqual(Access.actorsFor(roster[1], roster).map((a) => a.last_name), ['Evans', 'Evans', 'Evans']); // parent
  assert.deepEqual(Access.actorsFor(roster[4], roster).map((a) => a.last_name), ['']); // student, none saved
  for (const me of [roster[0], roster[1], roster[4]]) {
    const text = JSON.stringify(Access.actorsFor(me, roster));
    assert.ok(!text.includes('@') && !text.includes('555'), me.id + ' got an email or phone');
  }
});

test('Access.displayName: "First Last", or "First L." when no last name is saved', () => {
  assert.equal(Access.displayName({ first_name: ' Sam ', last_name: ' Evans ', last_initial: 'E' }), 'Sam Evans');
  assert.equal(Access.displayName({ first_name: 'Robin', last_name: '', last_initial: 'S' }), 'Robin S.');
  assert.equal(Access.displayName({ first_name: 'Robin', last_initial: 'S' }), 'Robin S.');
  assert.equal(Access.displayName({ first_name: 'Kai' }), 'Kai');
  assert.equal(Access.displayName(null), '');
});

test('describe: signed-in members get full last names on actors', () => {
  const env = setupEnv();
  env.context.Db.update('Roster', 'id', 'r-s3', { last_name: 'Silva' });
  env.context.Db.update('Roster', 'id', 'r-s1', { last_name: 'Evans' });
  const signIn = (email) => {
    env.context.requestCode(email);
    return plain(env.context.verifyCode(email, env.lastCode()));
  };
  assert.equal(signIn('admin@example.com').actors.find((a) => a.id === 'r-s3').last_name, 'Silva');
  const parent = signIn('parent.a@example.com');
  assert.equal(parent.actors.find((a) => a.id === 'r-s1').last_name, 'Evans');
  assert.ok(!JSON.stringify(parent).includes('Silva')); // still only the people they may act for
});

test('Access.safeEqual: equal only for identical strings', () => {
  assert.equal(Access.safeEqual('abc', 'abc'), true);
  assert.equal(Access.safeEqual('abc', 'abd'), false);
  assert.equal(Access.safeEqual('abc', 'abcd'), false);
});

test('requestCode: same answer for known, unknown, inactive, and malformed emails; mail only to the known one', () => {
  const env = setupEnv();
  const answers = ['parent.a@example.com', 'stranger@example.com', 'gone@example.com', 'nonsense']
    .map((e) => plain(env.context.requestCode(e)));
  assert.ok(answers.every((a) => a.ok === true && a.message === answers[0].message));
  assert.equal(env.mail.length, 1);
  assert.equal(env.mail[0].to, 'parent.a@example.com');
  assert.match(env.mail[0].body, /code is \d{6}/);
  assert.equal(env.mail[0].replyTo, 'judges@example.org'); // the starter lead email
});

test('requestCode: the email names the club from Settings', () => {
  const env = setupEnv();
  env.context.requestCode('parent.a@example.com');
  assert.equal(env.mail[0].subject, 'Your Our club Judge Hub sign-in code'); // the starter settings
  assert.equal(env.mail[0].name, 'Our club Judge Hub');
  assert.match(env.mail[0].body, /Our speech and debate club - Judge Recruiting Hub$/);

  const other = setupEnv();
  other.context.Db.update('Config', 'key', 'club_short_name', { value: 'LPSD' }, { all: true });
  other.context.Db.update('Config', 'key', 'club_full_name', { value: 'Lake Park Speech & Debate' }, { all: true });
  other.context.Db.update('Config', 'key', 'contact_email', { value: 'judges@lpsd.example.org' }, { all: true });
  other.context.Db.clearConfigCache();
  other.context.requestCode('parent.a@example.com');
  assert.equal(other.mail[0].subject, 'Your LPSD Judge Hub sign-in code');
  assert.equal(other.mail[0].name, 'LPSD Judge Hub');
  assert.equal(other.mail[0].replyTo, 'judges@lpsd.example.org');
  assert.match(other.mail[0].body, /Lake Park Speech & Debate - Judge Recruiting Hub$/);
  assert.doesNotMatch(other.mail[0].body, /Our club|Our speech/);
});

test('requestCode: nothing is sent unless MAIL_MODE is live', () => {
  const env = setupEnv({ mailMode: 'off' });
  env.context.requestCode('parent.a@example.com');
  assert.equal(env.mail.length, 0);
  env.props.delete('MAIL_MODE');
  env.context.requestCode('admin@example.com');
  assert.equal(env.mail.length, 0);
});

test('requestCode: at most 3 codes per email per 15 minutes', () => {
  const env = setupEnv();
  for (let i = 0; i < 5; i++) env.context.requestCode('admin@example.com');
  assert.equal(env.mail.length, 3);
  env.advance(15 * 60 * 1000 + 1);
  env.context.requestCode('admin@example.com');
  assert.equal(env.mail.length, 4);
});

test('verifyCode: correct code signs in, stores only hashes, and logs no email', () => {
  const env = setupEnv();
  env.context.requestCode(' PARENT.A@example.com ');
  const code = env.lastCode();
  const result = plain(env.context.verifyCode('parent.a@example.com', code.slice(0, 3) + ' ' + code.slice(3)));
  assert.equal(result.ok, true);
  assert.match(result.token, /^[0-9a-f]{64}$/);
  assert.deepEqual(result.me, { id: 'r-pa', first_name: 'Pat', last_initial: 'E', role: 'parent' });
  assert.deepEqual(result.actors.map((a) => a.id), ['r-pa', 'r-s1', 'r-s2']);
  const sessions = plain(env.context.Db.readTable('Sessions'));
  assert.equal(sessions.length, 1);
  assert.notEqual(sessions[0].token_hash, result.token);
  assert.equal(sessions[0].token_hash, env.context.Auth.sha256Hex(result.token));
  assert.equal(sessions[0].expires_at, new Date(Date.UTC(2026, 11, 31, 15, 0, 0)).toISOString()); // 30 days
  const sheetText = JSON.stringify([...env.spreadsheet.sheets].filter(([n]) => n !== 'Roster').map(([, s]) => s.rows));
  assert.ok(!sheetText.includes(code), 'raw code stored in a sheet');
  assert.ok(!sheetText.includes(result.token), 'raw token stored in a sheet');
  assert.ok(!sheetText.toLowerCase().includes('parent.a@example.com'), 'email written outside the roster');
  const audit = plain(env.context.Db.readTable('AuditLog'));
  assert.equal(audit[0].action, 'sign_in');
  assert.equal(audit[0].actor_id, 'r-pa');
});

test('verifyCode: wrong, reused, expired, and locked-out codes fail with one message', () => {
  const env = setupEnv();
  const bad = env.context.Auth.MESSAGES.BAD_CODE;
  env.context.requestCode('admin@example.com');
  const code = env.lastCode();
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal(plain(env.context.verifyCode('admin@example.com', wrong)).message, bad);
  assert.equal(plain(env.context.verifyCode('admin@example.com', code)).ok, true);
  assert.equal(plain(env.context.verifyCode('admin@example.com', code)).message, bad); // used once already

  env.advance(15 * 60 * 1000 + 1); // reset the request limit
  env.context.requestCode('admin@example.com');
  const second = env.lastCode();
  env.advance(10 * 60 * 1000 + 1);
  assert.equal(plain(env.context.verifyCode('admin@example.com', second)).message, bad); // expired

  env.context.requestCode('admin@example.com');
  const third = env.lastCode();
  const other = third === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) env.context.verifyCode('admin@example.com', other);
  assert.equal(plain(env.context.verifyCode('admin@example.com', third)).message, bad); // locked out after 5 tries

  assert.equal(plain(env.context.verifyCode('admin@example.com', 'abc')).message, bad);
  assert.equal(plain(env.context.verifyCode('stranger@example.com', '123456')).message, bad);
});

test('whoAmI and session: valid, expired, unknown, and removed people', () => {
  const env = setupEnv();
  env.context.requestCode('sky@example.com');
  const { token } = plain(env.context.verifyCode('sky@example.com', env.lastCode()));
  const me = plain(env.context.whoAmI(token));
  assert.equal(me.ok, true);
  assert.deepEqual(me.actors.map((a) => a.id), ['r-s2']);
  assert.equal(plain(env.context.whoAmI('f'.repeat(64))).ok, false); // unknown token
  assert.equal(plain(env.context.whoAmI('not-a-token')).ok, false);
  assert.equal(plain(env.context.whoAmI(undefined)).ok, false);

  env.context.Db.update('Roster', 'id', 'r-s2', { active: false }); // removed from the roster
  assert.equal(plain(env.context.whoAmI(token)).ok, false);
  env.context.Db.update('Roster', 'id', 'r-s2', { active: true });
  assert.equal(plain(env.context.whoAmI(token)).ok, true);

  env.advance(30 * 86400000 + 1); // past the 30 days
  assert.equal(plain(env.context.whoAmI(token)).ok, false);
});

test('signOut: the token stops working', () => {
  const env = setupEnv();
  env.context.requestCode('robin@example.com');
  const { token } = plain(env.context.verifyCode('robin@example.com', env.lastCode()));
  assert.equal(plain(env.context.signOut(token)).ok, true);
  assert.equal(plain(env.context.whoAmI(token)).ok, false);
});

test('public calls hide internal errors', () => {
  const env = createEnv({ trackerId: null }); // tracker not configured
  const r = plain(env.context.requestCode('admin@example.com'));
  assert.equal(r.ok, false);
  assert.ok(!/TRACKER_ID|Error|stack/i.test(r.message));
});

test('random codes are 6 digits and tokens are 64 hex characters', () => {
  const env = createEnv();
  const codes = new Set();
  for (let i = 0; i < 200; i++) {
    const c = env.context.Auth.randomDigits(6);
    assert.match(c, /^\d{6}$/);
    codes.add(c);
  }
  assert.ok(codes.size > 190, 'codes repeat too often');
  assert.match(env.context.Auth.randomHex(64), /^[0-9a-f]{64}$/);
});

// Review fixes (Gemini review on PR #6)
test('requestCode: made-up emails cannot use up the hourly limit', () => {
  const env = setupEnv();
  for (let i = 0; i < 150; i++) env.context.requestCode(`bogus${i}@example.com`);
  env.context.requestCode('admin@example.com');
  assert.equal(env.mail.length, 1);
  assert.equal(env.mail[0].to, 'admin@example.com');
});

test('requestCode: the hourly limit counts real emails sent', () => {
  const env = setupEnv();
  for (let i = 0; i < 120; i++) {
    env.context.Db.append('Roster', { id: `r-x${i}`, email: `m${i}@example.com`, first_name: 'M', last_initial: 'X', role: 'parent', family_id: 'fam-x', is_student: 'FALSE', active: 'TRUE' });
  }
  for (let i = 0; i < 120; i++) env.context.requestCode(`m${i}@example.com`);
  assert.equal(env.mail.length, 100);
});

test('only valid members sign in: wrong role or blank id are refused everywhere', () => {
  const env = setupEnv();
  env.context.Db.append('Roster', { id: 'r-v', email: 'vol@example.com', first_name: 'V', last_initial: 'V', role: 'volunteer', is_student: 'FALSE', active: 'TRUE' });
  env.context.Db.append('Roster', { id: '', email: 'blank@example.com', first_name: 'B', last_initial: 'B', role: 'parent', is_student: 'FALSE', active: 'TRUE' });
  env.context.requestCode('vol@example.com');
  env.context.requestCode('blank@example.com');
  assert.equal(env.mail.length, 0); // treated like unknown emails
  // A session that already exists stops working if the role becomes invalid.
  env.context.requestCode('sky@example.com');
  const { token } = plain(env.context.verifyCode('sky@example.com', env.lastCode()));
  env.context.Db.update('Roster', 'id', 'r-s2', { role: 'Student ' });
  env.context.CacheService.getScriptCache().remove('sess:' + env.context.Auth.sha256Hex(token));
  assert.equal(env.context.Auth.session(token), null);
  assert.equal(Access.canActFor({ id: '', role: 'student', active: 'TRUE' }, [], ''), false);
  assert.equal(Access.isValidMember({ id: 'r1', role: 'admin', active: 'TRUE' }), true);
  assert.equal(Access.isValidMember({ id: 'r1', role: 'Admin', active: 'TRUE' }), false);
});

test('requestCode: a failed email gives the same answer and keeps the earlier code', () => {
  const env = setupEnv();
  env.context.requestCode('admin@example.com');
  const first = env.lastCode();
  env.context.MailApp.sendEmail = () => { throw new Error('Gmail quota'); };
  const known = plain(env.context.requestCode('admin@example.com'));
  const unknown = plain(env.context.requestCode('stranger@example.com'));
  assert.deepEqual(known, unknown);
  assert.equal(known.ok, true);
  assert.equal(env.lock.held, false);
  assert.equal(plain(env.context.verifyCode('admin@example.com', first)).ok, true); // earlier code still works
});

test('requestCode: the email is sent after the lock is released', () => {
  const env = setupEnv();
  let heldDuringSend = null;
  env.context.MailApp.sendEmail = () => { heldDuringSend = env.lock.held; };
  env.context.requestCode('admin@example.com');
  assert.equal(heldDuringSend, false);
});

test('signOut: a cached session is revoked at once', () => {
  const env = setupEnv();
  env.context.requestCode('robin@example.com');
  const { token } = plain(env.context.verifyCode('robin@example.com', env.lastCode()));
  assert.equal(plain(env.context.whoAmI(token)).ok, true); // fills the session cache
  env.context.signOut(token);
  assert.equal(plain(env.context.whoAmI(token)).ok, false);
});

test('Email.sendCode: blank club names fall back to plain words; line breaks never reach a header', () => {
  const env = setupEnv();
  env.context.Email.sendCode('pat@example.com', '123456', 'judges@example.org', { shortName: '', fullName: '' });
  assert.equal(env.mail[0].subject, 'Your Judge Hub sign-in code');
  assert.equal(env.mail[0].name, 'Judge Hub');
  assert.match(env.mail[0].body, /\nJudge Recruiting Hub$/);
  env.context.Email.sendCode('pat@example.com', '123456', 'judges@example.org', { shortName: 'LPSD\r\nBcc: x@example.com', fullName: 'Lake\nPark' });
  assert.doesNotMatch(env.mail[1].subject + env.mail[1].name, /[\r\n]/);
  assert.equal(env.mail[1].name, 'LPSD Bcc: x@example.com Judge Hub');
  assert.match(env.mail[1].body, /Lake Park - Judge Recruiting Hub$/);
  env.context.Email.sendCode('pat@example.com', '123456', 'judges@example.org');
  assert.equal(env.mail[2].subject, 'Your Judge Hub sign-in code'); // no club given at all
});
