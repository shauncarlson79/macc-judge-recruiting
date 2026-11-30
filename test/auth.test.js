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
  assert.deepEqual(ids(ROSTER[0]), ['r-admin', 'r-s1', 'r-s2', 'r-s3']); // admin: self + all active students
  assert.deepEqual(ids(ROSTER[1]), ['r-pa', 'r-s1', 'r-s2']); // parent: self + own family's students
  assert.deepEqual(ids(ROSTER[4]), ['r-s3']); // student: self only
  assert.deepEqual(ids(ROSTER[5]), []); // inactive: nobody
  assert.deepEqual(ids({ ...ROSTER[1], role: 'coach' }), []); // unknown role: nobody
  assert.equal(Access.canActFor(ROSTER[1], ROSTER, 'r-s3'), false); // another family's student
  assert.ok(!JSON.stringify(Access.actorsFor(ROSTER[0], ROSTER)).includes('@')); // never emails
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
  assert.equal(env.mail[0].replyTo, 'MoorheadJudges@ncfca.org');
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
