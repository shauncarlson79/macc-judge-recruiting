'use strict';
// The hub comes back with the sign-in check and the code (speed audit Q1), and the after-sign-in warm-up is one call
// (Q6). Every person and address here is made up (example.com).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-s1', email: '', first_name: 'Sam', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-s3', email: 'robin@example.com', first_name: 'Robin', last_initial: 'S', role: 'student', family_id: 'fam-b', is_student: 'TRUE', active: 'TRUE' },
];

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.verify = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code);
  };
  return env;
}

test('verifyCode: someone who recruits only as themselves gets their hub with the sign-in', () => {
  const env = setupEnv();
  const r = plain(env.verify('robin@example.com'));
  assert.equal(r.ok, true);
  assert.equal(r.hub.ok, true);
  assert.equal(r.hub.actor.id, 'r-s3');
  assert.deepEqual(r.hub, plain(env.context.hubData(r.token, 'r-s3')), 'the same answer hubData gives');
  assert.equal(r.person, undefined, 'no roster row is sent');
  assert.equal(r.rosterRows, undefined, 'no roster is sent');
});

test('verifyCode: a parent with a choice and an admin get no hub (they pick, or land on Admin home)', () => {
  const env = setupEnv();
  const parent = plain(env.verify('parent@example.com'));
  assert.equal(parent.ok, true);
  assert.ok(parent.actors.length > 1);
  assert.equal(parent.hub, undefined);
  const admin = plain(env.verify('admin@example.com'));
  assert.equal(admin.ok, true);
  assert.equal(admin.hub, undefined);
});

test('verifyCode: a wrong code still gets only the plain refusal', () => {
  const env = setupEnv();
  env.context.requestCode('robin@example.com');
  assert.deepEqual(Object.keys(plain(env.context.verifyCode('robin@example.com', '000000'))).sort(), ['message', 'ok']);
});

test('whoAmI: the hub for the person this device recruits as, only when allowed', () => {
  const env = setupEnv();
  const parent = env.verify('parent@example.com').token;
  const admin = env.verify('admin@example.com').token;
  const r = plain(env.context.whoAmI(parent, 'r-s1'));
  assert.equal(r.ok, true);
  assert.equal(r.hub.actor.id, 'r-s1');
  assert.deepEqual(r.hub, plain(env.context.hubData(parent, 'r-s1')));
  assert.equal(plain(env.context.whoAmI(parent, 'r-s3')).hub, undefined, 'another family: no hub, sign-in still fine');
  assert.equal(plain(env.context.whoAmI(parent, 'r-s3')).ok, true);
  assert.equal(plain(env.context.whoAmI(parent)).hub, undefined, 'none asked for');
  assert.equal(plain(env.context.whoAmI(parent, { id: 'r-s1' })).hub, undefined, 'only a plain id');
  assert.equal(plain(env.context.whoAmI(admin, 'r-s1')).hub, undefined, 'an admin on the Admin home');
  assert.equal(plain(env.context.whoAmI(admin, 'r-s1', true)).hub.actor.id, 'r-s1', 'an admin seeing the app as Sam');
  assert.deepEqual(plain(env.context.whoAmI('', 'r-s1')), { ok: false, signedIn: false });
});

test('whoAmI: a hub that fails to build is left out, and the sign-in check still answers', () => {
  const env = setupEnv();
  const parent = env.verify('parent@example.com').token;
  const real = env.context.InvitesApi.hubFor;
  env.context.InvitesApi.hubFor = () => { throw new Error('boom'); };
  try {
    const r = plain(env.context.whoAmI(parent, 'r-s1'));
    assert.equal(r.ok, true);
    assert.equal(r.hub, undefined);
  } finally { env.context.InvitesApi.hubFor = real; }
});

test('memberWarmup: the Guide, organizations, and Club progress in one call, each as its own call answers', () => {
  const env = setupEnv();
  const parent = env.verify('parent@example.com').token;
  const w = plain(env.context.memberWarmup(parent));
  assert.equal(w.ok, true);
  assert.deepEqual(w.content, plain(env.context.memberContent(parent)));
  assert.deepEqual(w.orgs, plain(env.context.orgData(parent)));
  assert.deepEqual(w.board, plain(env.context.clubBoard(parent)));
  assert.deepEqual(plain(env.context.memberWarmup('')), { ok: false, signedIn: false });
  assert.deepEqual(plain(env.context.memberWarmup('ab'.repeat(32))), { ok: false, signedIn: false });
});

// PR #81 Gemini review.
test('memberWarmup: one part that fails is left out, with no detail, and the others still come back', () => {
  const env = setupEnv();
  const parent = env.verify('parent@example.com').token;
  const real = env.context.OrgsApi.orgData;
  env.context.OrgsApi.orgData = () => { throw new Error('secret detail'); };
  try {
    const w = plain(env.context.memberWarmup(parent));
    assert.equal(w.ok, true);
    assert.deepEqual(w.orgs, { ok: false });
    assert.equal(w.content.ok, true);
    assert.equal(w.board.ok, true);
    assert.doesNotMatch(JSON.stringify(w), /secret detail/);
  } finally { env.context.OrgsApi.orgData = real; }
});

test('memberWarmup: a sign-in that ends partway answers as signed out', () => {
  const env = setupEnv();
  const parent = env.verify('parent@example.com').token;
  const real = env.context.BoardApi.clubBoard;
  env.context.BoardApi.clubBoard = () => ({ ok: false, signedIn: false });
  try {
    assert.deepEqual(plain(env.context.memberWarmup(parent)), { ok: false, signedIn: false });
  } finally { env.context.BoardApi.clubBoard = real; }
});

test('verifyCode: the Roster tab is read once, and no roster rows ride on the answer', () => {
  const env = setupEnv();
  env.context.requestCode('robin@example.com');
  const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
  const sheet = env.spreadsheet.getSheetByName('Roster');
  const real = sheet.getDataRange.bind(sheet);
  let reads = 0;
  sheet.getDataRange = () => { reads++; return real(); };
  const r = plain(env.context.verifyCode('robin@example.com', code));
  sheet.getDataRange = real;
  assert.equal(r.ok, true);
  assert.equal(reads, 1);
  assert.doesNotMatch(JSON.stringify(r), /parent@example\.com|admin@example\.com/);
});
