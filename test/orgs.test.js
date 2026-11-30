'use strict';
// Tests for the organization tracker (src/shared/orgs.js, src/server/orgs.js). Every person, place, and address here
// is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Orgs = require('../src/shared/orgs.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const CATS = [{ id: 'oc-church-and-ministry', label: 'Church and ministry', sort: '1', active: 'TRUE' },
  { id: 'oc-old', label: 'Old', sort: '2', active: 'FALSE' }];

test('Orgs.nameKey and findDuplicate: the same place under small spelling differences', () => {
  assert.equal(Orgs.nameKey('The First Lutheran Church'), 'first lutheran');
  assert.equal(Orgs.nameKey('First Lutheran'), 'first lutheran');
  assert.equal(Orgs.nameKey('Smith & Sons, Inc.'), 'smith sons');
  assert.equal(Orgs.nameKey('The Church'), 'the church'); // all filler: keep the words
  const orgs = [{ id: 'o1', name: 'First Lutheran Church' }, { id: 'o2', name: 'Grace Bible' }];
  assert.equal(Orgs.findDuplicate('first lutheran', orgs).id, 'o1');
  assert.equal(Orgs.findDuplicate('First Baptist', orgs), null);
});

test('Orgs.validateNew: cleans good input and refuses bad input', () => {
  const good = Orgs.validateNew({ name: '  Grace  Bible ', category_id: 'oc-church-and-ministry', public_contact: 'office@example.org' }, CATS);
  assert.deepEqual(good.value, { name: 'Grace Bible', category_id: 'oc-church-and-ministry', public_contact: 'office@example.org', notes: '' });
  const cases = [[{ name: 'X' }, /name/], [{ name: 'x'.repeat(101) }, /100/], [{ category_id: 'oc-old' }, /category/],
    [{ category_id: ['oc-church-and-ministry'] }, /category/], [{ public_contact: 'x'.repeat(201) }, /200/], [{ notes: 'x'.repeat(501) }, /500/]];
  for (const [patch, re] of cases) {
    const r = Orgs.validateNew({ name: 'Grace Bible', category_id: 'oc-church-and-ministry', ...patch }, CATS);
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.match(r.message, re);
  }
  assert.equal(Orgs.validateStatus('open').ok, false); // only releasing sets open
  assert.equal(Orgs.validateStatus('sharing').ok, true);
});

// Server calls, against the in-memory fake.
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
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}
const NEW = { name: 'Grace Bible Church', category_id: 'oc-church-and-ministry', public_contact: 'office@example.org', notes: 'Pastor prefers email' };

test('orgSave add: claimed for the student, notes only shown to that family and admins', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  assert.deepEqual(plain(env.context.orgData('bad')), { ok: false, signedIn: false });
  const r = plain(env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }));
  assert.equal(r.ok, true, r.message);
  const mine = r.orgs.find((o) => o.id === r.saved);
  assert.equal(mine.claimed_for, 'Sam E.');
  assert.equal(mine.status_id, 'claimed');
  assert.equal(mine.notes, 'Pastor prefers email');
  const other = plain(env.context.orgData(env.signIn('robin@example.com'))).orgs[0];
  assert.equal(other.claimed_for, 'Sam E.');
  assert.equal(other.can_edit, false);
  assert.equal(other.notes, undefined);
  assert.equal(other.contacts, undefined);
  assert.equal(plain(env.context.orgData(env.signIn('admin@example.com'))).orgs[0].notes, 'Pastor prefers email');
  const audit = env.context.Db.readTable('AuditLog').filter((a) => /^org_/.test(a.action));
  assert.doesNotMatch(JSON.stringify(audit), /Pastor|office@example/);
});

test('orgSave add: a duplicate name is caught, and only for a student you may act for', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW });
  const robin = env.signIn('robin@example.com');
  const dup = plain(env.context.orgSave(robin, 'r-s3', { action: 'add', org: { ...NEW, name: 'The Grace Bible' } }));
  assert.equal(dup.ok, false);
  assert.equal(dup.duplicate.claimed, true);
  assert.match(env.context.orgSave(parent, 'r-s3', { action: 'add', org: NEW }).message, /can.t claim/);
  assert.equal(env.context.Db.readTable('Organizations').length, 1);
});

test('orgSave: only the claimed family or an admin can change it; release, claim, and reassign', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  const robin = env.signIn('robin@example.com');
  for (const change of [{ action: 'status', status_id: 'sharing' }, { action: 'notes', notes: 'x' }, { action: 'release' },
    { action: 'contact', contact: { method_id: 'cm-email', contact_date: '2026-11-30' } }]) {
    assert.match(env.context.orgSave(robin, 'r-s3', { ...change, org_id: id }).message, /Only the family/, change.action);
  }
  assert.match(env.context.orgSave(robin, 'r-s3', { action: 'claim', org_id: id }).message, /already claimed/);
  // The family logs a contact (status moves to Contacted), then releases it; Robin can claim it.
  const methods = env.context.Db.readTable('ContactMethods');
  const logged = plain(env.context.orgSave(parent, 'r-s1', { action: 'contact', org_id: id, contact: { method_id: methods[0].id, contact_date: '2026-11-29', outcome: 'Left a message' } }));
  assert.equal(logged.orgs[0].status_id, 'contacted');
  assert.equal(logged.orgs[0].contacts[0].outcome, 'Left a message');
  assert.equal(plain(env.context.orgSave(parent, 'r-s1', { action: 'release', org_id: id })).orgs[0].status_id, 'open');
  const claimed = plain(env.context.orgSave(robin, 'r-s3', { action: 'claim', org_id: id }));
  assert.equal(claimed.orgs[0].claimed_for, 'Robin S.');
  // Only admins reassign.
  assert.match(env.context.orgSave(robin, 'r-s3', { action: 'reassign', org_id: id, to_id: 'r-s1' }).message, /Only an admin/);
  const admin = env.signIn('admin@example.com');
  assert.equal(plain(env.context.orgSave(admin, 'r-admin', { action: 'reassign', org_id: id, to_id: 'r-s1' })).orgs[0].claimed_for, 'Sam E.');
  assert.match(env.context.orgSave(admin, 'r-admin', { action: 'reassign', org_id: id, to_id: 'r-nobody' }).message, /Pick a student/);
});

test('orgSave: bad changes are refused and write nothing', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  const before = env.context.Db.readTable('AuditLog').length;
  assert.match(env.context.orgSave(parent, 'r-s1', { action: 'delete', org_id: id }).message, /Nothing to save/);
  assert.match(env.context.orgSave(parent, 'r-s1', 'nope').message, /Nothing to save/);
  assert.match(env.context.orgSave(parent, 'r-s1', { action: 'status', org_id: id, status_id: 'open' }).message, /where things stand/);
  assert.match(env.context.orgSave(parent, 'r-s1', { action: 'status', org_id: 'org-missing', status_id: 'sharing' }).message, /wasn.t found/);
  assert.match(env.context.orgSave(parent, 'r-s1', { action: 'contact', org_id: id, contact: { method_id: 'cm-nope', contact_date: '2026-11-30' } }).message, /followed up/);
  assert.equal(env.context.Db.readTable('AuditLog').length, before);
  assert.equal(env.context.Db.readTable('OrgContacts').length, 0);
});
