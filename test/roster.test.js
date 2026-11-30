'use strict';
// Tests for roster admin (src/shared/roster.js, src/server/admin.js). Every person and address here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Roster = require('../src/shared/roster.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const ROWS = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-s1', email: '', first_name: 'Sam', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-old', email: 'old@example.com', first_name: 'Oli', last_initial: 'D', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'FALSE' },
];
const FAMS = [{ id: 'fam-a', name: 'Evans', active: 'TRUE' }, { id: 'fam-x', name: 'Gone', active: 'FALSE' }];
const NEW = { id: '', first_name: ' Robin ', last_initial: 'smith', email: 'Robin@Example.com', role: 'parent', family_id: 'fam-a', active: true };
const check = (patch, me = 'r-admin') => Roster.validatePerson({ ...NEW, ...patch }, ROWS, FAMS, me);

test('Roster.validatePerson: cleans a good new person', () => {
  const r = check({});
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { first_name: 'Robin', last_initial: 'S', email: 'robin@example.com', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' });
  assert.equal(r.newFamily, '');
  assert.equal(check({ role: 'student', email: '' }).value.is_student, 'TRUE'); // students may have no email
  assert.equal(check({ role: 'admin', family_id: '' }).ok, true); // admins need no family
});

test('Roster.validatePerson: refuses bad input with a plain message', () => {
  const cases = [
    [{ first_name: ' ' }, /first name/], [{ first_name: 'x'.repeat(41) }, /40 letters/],
    [{ last_initial: '' }, /last name/], [{ last_initial: '7' }, /last name/],
    [{ role: 'owner' }, /role/], [{ role: ['admin'] }, /role/],
    [{ email: 'nope' }, /email/], [{ email: '' }, /need an email/],
    [{ email: 'PARENT@example.com ' }, /already uses that email/],
    [{ family_id: '' }, /family/], [{ family_id: 'fam-x' }, /family/], [{ family_id: 'fam-zzz' }, /family/],
    [{ family_id: '', new_family: 'evans' }, /already on the roster/], [{ new_family: 'x'.repeat(61) }, /60 letters/],
    [{ id: 'r-nobody' }, /wasn.t found/],
  ];
  for (const [patch, re] of cases) {
    const r = check(patch);
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.match(r.message, re, JSON.stringify(patch));
  }
});

test('Roster.validatePerson: an inactive person’s email is free, and a new family can be named', () => {
  assert.equal(check({ email: 'old@example.com' }).ok, true);
  const r = check({ family_id: '', new_family: '  Garcia  ' });
  assert.equal(r.ok, true);
  assert.equal(r.newFamily, 'Garcia');
  assert.equal(r.value.family_id, '');
});

test('Roster.validatePerson: admins can’t lock themselves or the club out', () => {
  const me = { id: 'r-admin', first_name: 'Alex', last_initial: 'A', email: 'admin@example.com', role: 'admin', family_id: '' };
  assert.match(Roster.validatePerson({ ...me, active: false }, ROWS, FAMS, 'r-admin').message, /yourself inactive/);
  assert.match(Roster.validatePerson({ ...me, role: 'parent', family_id: 'fam-a' }, ROWS, FAMS, 'r-admin').message, /own role/);
  // Another admin (r-pa promoted elsewhere) can't remove the only active admin either.
  const two = ROWS.concat([{ id: 'r-ad2', email: 'ad2@example.com', first_name: 'Bo', last_initial: 'B', role: 'admin', family_id: '', active: 'TRUE' }]);
  assert.equal(Roster.validatePerson({ ...me, active: false }, two, FAMS, 'r-ad2').ok, true);
  assert.match(Roster.validatePerson({ ...me, active: false }, ROWS, FAMS, 'r-other').message, /at least one active admin/);
});

test('Roster.changedFields: names only the fields that changed', () => {
  const v = check({ id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E' }).value;
  assert.deepEqual(Roster.changedFields(ROWS[1], v), []);
  assert.deepEqual(Roster.changedFields(ROWS[1], { ...v, active: 'FALSE' }), ['active']);
});

// Server calls, against the in-memory fake.
function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROWS.forEach((r) => env.context.Db.append('Roster', r));
  FAMS.forEach((f) => env.context.Db.append('Families', f));
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}

test('rosterData: admins only; others are refused or asked to sign in', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.rosterData('bad')), { ok: false, signedIn: false });
  assert.match(env.context.rosterData(env.signIn('parent@example.com')).message, /Only an admin/);
  const r = plain(env.context.rosterData(env.signIn('admin@example.com')));
  assert.equal(r.ok, true);
  assert.equal(r.me, 'r-admin');
  assert.deepEqual(r.families, [{ id: 'fam-a', name: 'Evans' }]); // inactive families hidden
  assert.equal(r.people.length, 4); // inactive people listed, so they can be turned back on
  assert.equal(r.people[r.people.length - 1].id, 'r-old'); // active people first
  assert.equal(r.people.find((p) => p.id === 'r-s1').is_student, true);
});

test('rosterSave: adds a person with a new family, logged without names or emails', () => {
  const env = setupEnv();
  const token = env.signIn('admin@example.com');
  const r = plain(env.context.rosterSave(token, { ...NEW, family_id: '', new_family: 'Garcia' }));
  assert.equal(r.ok, true, r.message);
  const added = r.people.find((p) => p.id === r.saved);
  assert.equal(added.email, 'robin@example.com');
  const fam = r.families.find((f) => f.name === 'Garcia');
  assert.equal(added.family_id, fam.id);
  const audit = env.context.Db.readTable('AuditLog').filter((a) => a.action === 'roster_save');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].summary, 'Added a parent (new family)');
  assert.doesNotMatch(JSON.stringify(audit), /robin|Robin|Garcia/);
  // The new parent can now sign in.
  assert.equal(env.context.whoAmI(env.signIn('robin@example.com')).ok, true);
});

test('rosterSave: deactivating someone signs them out on their next call', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  assert.equal(env.context.whoAmI(parent).ok, true);
  const admin = env.signIn('admin@example.com');
  const r = plain(env.context.rosterSave(admin, { id: 'r-pa', first_name: 'Pat', last_initial: 'E', email: 'parent@example.com', role: 'parent', family_id: 'fam-a', active: false }));
  assert.equal(r.ok, true, r.message);
  assert.equal(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'roster_save')[0].summary, 'Changed active');
  assert.equal(env.context.whoAmI(parent).signedIn, false);
});

test('rosterSave: refuses non-admins, bad input, no-op saves, and self lock-out', () => {
  const env = setupEnv();
  assert.match(env.context.rosterSave(env.signIn('parent@example.com'), NEW).message, /Only an admin/);
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.rosterSave(admin, { ...NEW, email: 'parent@example.com' }).message, /already uses/);
  assert.match(env.context.rosterSave(admin, { id: 'r-pa', first_name: 'Pat', last_initial: 'E', email: 'parent@example.com', role: 'parent', family_id: 'fam-a' }).message, /Nothing to save/);
  assert.match(env.context.rosterSave(admin, { id: 'r-admin', first_name: 'Alex', last_initial: 'A', email: 'admin@example.com', role: 'admin', family_id: '', active: false }).message, /yourself/);
  assert.match(env.context.rosterSave(admin, 'not an object').message, /first name/);
  assert.equal(env.context.Db.readTable('Roster').length, 4); // nothing was written
});
