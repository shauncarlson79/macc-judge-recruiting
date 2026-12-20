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
  { id: 'r-s2', email: '', first_name: 'Sky', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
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
  assert.match(env.context.orgSave(parent, 'r-s3', { action: 'add', org: NEW }).message, /claimed for a student/);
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

// PR #18 review fixes.
const methodId = (env) => env.context.Db.readTable('ContactMethods')[0].id;

test('orgSave: history stays with the family; release clears notes; each family sees only its own contacts', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  env.context.orgSave(parent, 'r-s1', { action: 'contact', org_id: id, contact: { method_id: methodId(env), contact_date: '2026-11-29', outcome: 'Evans call' } });
  env.context.orgSave(parent, 'r-s1', { action: 'release', org_id: id });
  assert.equal(env.context.Db.readTable('Organizations')[0].notes, '');
  const robin = env.signIn('robin@example.com');
  const claimed = plain(env.context.orgSave(robin, 'r-s3', { action: 'claim', org_id: id })).orgs[0];
  assert.equal(claimed.notes, '');
  assert.deepEqual(claimed.contacts, []);
  const admin = plain(env.context.orgData(env.signIn('admin@example.com'))).orgs[0];
  assert.equal(admin.contacts[0].outcome, 'Evans call'); // admins see every family's contacts
  // Reassigning to another family clears notes too.
  env.context.orgSave(robin, 'r-s3', { action: 'notes', org_id: id, notes: 'Smith notes' });
  env.context.orgSave(env.signIn('admin@example.com'), 'r-admin', { action: 'reassign', org_id: id, to_id: 'r-s1' });
  assert.equal(env.context.Db.readTable('Organizations')[0].notes, '');
});

test('orgSave: claims go only to students; anyone in the student\u2019s family may edit', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  assert.match(env.context.orgSave(parent, 'r-pa', { action: 'add', org: NEW }).message, /claimed for a student/);
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  // Sky (Sam's sibling, no email) is reached through the parent; the family view treats siblings alike.
  const fakeSky = { id: 'r-s2', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' };
  const Orgs = env.context.Orgs;
  assert.equal(Orgs.canEdit(fakeSky, env.context.Db.readTable('Roster'), env.context.Db.readTable('Organizations')[0]), true);
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.orgSave(admin, 'r-admin', { action: 'reassign', org_id: id, to_id: 'r-admin' }).message, /Pick a student/);
});

test('orgSave: an unclaimed organization must be claimed first, and a claim never overwrites a decision', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  env.context.orgSave(parent, 'r-s1', { action: 'release', org_id: id });
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.orgSave(admin, 'r-admin', { action: 'status', org_id: id, status_id: 'declined' }).message, /Claim it first/);
  env.context.Db.update('Organizations', 'id', id, { status_id: 'declined' }); // as if typed into the sheet
  assert.match(env.context.orgSave(env.signIn('robin@example.com'), 'r-s3', { action: 'claim', org_id: id }).message, /already claimed/);
});

test('orgSave: the contact row is written only after the organization updates', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  const real = env.context.Db.update;
  env.context.Db.update = (name, ...rest) => (name === 'Organizations' ? false : real(name, ...rest));
  const r = env.context.orgSave(parent, 'r-s1', { action: 'contact', org_id: id, contact: { method_id: methodId(env), contact_date: '2026-11-29' } });
  assert.equal(r.ok, false);
  assert.equal(env.context.Db.readTable('OrgContacts').length, 0);
});

test('orgSave: someone made inactive or signed out while waiting for the lock can\u2019t save', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const stale = env.context.Auth.session(parent);
  env.context.Db.update('Roster', 'id', 'r-pa', { active: 'FALSE' });
  env.context.Auth.session = () => stale;
  assert.equal(env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).signedIn, false);
  env.context.Db.update('Roster', 'id', 'r-pa', { active: 'TRUE' });
  env.context.Db.update('Sessions', 'token_hash', env.context.Auth.sha256Hex(parent), { expires_at: '2026-01-01T00:00:00.000Z' });
  assert.equal(env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).signedIn, false);
  assert.equal(env.context.Db.readTable('Organizations').length, 0);
});

test('Orgs.list and orgSave: stable order, and stray spaces in ids and statuses still match', () => {
  const orgs = [{ id: 'b', name: 'Same' }, { id: 'a', name: 'same' }, { id: 'c', name: 'Alpha', status_id: ' sharing ', claimed_by_id: ' r-s1 ' }];
  const roster = [{ id: 'r-s1', first_name: 'Sam', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' }];
  const contacts = [
    { org_id: 'c', contact_date: '2026-11-29', created_at: '2026-11-29T10:00:00Z', outcome: 'first', entered_by_id: 'r-s1' },
    { org_id: 'c', contact_date: '2026-11-29', created_at: '2026-11-29T15:00:00Z', outcome: 'second', entered_by_id: 'r-s1' },
  ];
  const view = Orgs.list(orgs, contacts, roster[0], roster);
  assert.deepEqual(view.map((o) => o.id), ['c', 'a', 'b']);
  assert.equal(view[0].status_id, 'sharing');
  assert.equal(view[0].claimed_for, 'Sam E.');
  assert.deepEqual(view[0].contacts.map((c) => c.outcome), ['second', 'first']); // same day: newest first
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  const m = env.context.Db.readTable('ContactMethods')[0];
  env.context.Db.update('ContactMethods', 'id', m.id, { id: ' ' + m.id + ' ' });
  assert.equal(env.context.orgSave(parent, 'r-s1', { action: 'contact', org_id: id, contact: { method_id: m.id, contact_date: '2026-11-29' } }).ok, true);
});

// PR #18 follow-up review fixes.
test('orgSave: an admin\u2019s contact for another family is filed under that family', () => {
  const env = setupEnv();
  const robin = env.signIn('robin@example.com');
  const id = env.context.orgSave(robin, 'r-s3', { action: 'add', org: NEW }).saved;
  env.context.Db.update('Roster', 'id', 'r-admin', { family_id: 'fam-a' }); // an admin who is also an Evans parent
  const admin = env.signIn('admin@example.com');
  env.context.orgSave(admin, 'r-admin', { action: 'contact', org_id: id, contact: { method_id: methodId(env), contact_date: '2026-11-29', outcome: 'Admin call' } });
  assert.equal(plain(env.context.orgData(robin)).orgs[0].contacts[0].outcome, 'Admin call'); // the claimed family sees it
  env.context.orgSave(robin, 'r-s3', { action: 'release', org_id: id });
  const parent = env.signIn('parent@example.com');
  const evans = plain(env.context.orgSave(parent, 'r-s1', { action: 'claim', org_id: id })).orgs[0];
  assert.deepEqual(evans.contacts, []); // the admin's own family doesn't
  assert.equal(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'org_contact')[0].actor_id, 'r-admin');
});

test('orgData and add: edit rights and claim offers match what orgSave allows', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  env.context.orgSave(parent, 'r-s1', { action: 'release', org_id: id });
  const adminView = plain(env.context.orgData(env.signIn('admin@example.com'))).orgs[0];
  assert.equal(adminView.can_edit, false); // open: claim or reassign first
  assert.deepEqual(adminView.contacts, []); // admins still get the history fields
  env.context.Db.update('Organizations', 'id', id, { status_id: 'declined' });
  const dup = plain(env.context.orgSave(env.signIn('robin@example.com'), 'r-s3', { action: 'add', org: NEW }));
  assert.equal(dup.duplicate.claimed, true);
  assert.match(dup.message, /isn.t open to claim/);
});

test('Orgs.list: claimed-for shows the full name when one is saved (RFC #67), else "First L."', () => {
  const roster = [
    { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', last_name: 'Evans', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
    { id: 'r-s1', email: '', first_name: 'Sam', last_initial: 'E', last_name: ' Evans ', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
    { id: 'r-s3', email: 'robin@example.com', first_name: 'Robin', last_initial: 'S', last_name: '', role: 'student', family_id: 'fam-b', is_student: 'TRUE', active: 'TRUE' },
  ];
  const orgs = [{ id: 'o1', name: 'Grace Bible', claimed_by_id: 'r-s1' }, { id: 'o2', name: 'Hope Lutheran', claimed_by_id: 'r-s3' }];
  const view = Orgs.list(orgs, [], roster[2], roster);
  assert.deepEqual(view.map((o) => o.claimed_for), ['Sam Evans', 'Robin S.']);
  assert.ok(!JSON.stringify(view).includes('@')); // never emails
});

// Instant org saves (Owner approved Dec 20 2026): contact, status, and notes in one call, all or none, with a request id.
test('orgSave update: contact, status, and notes save together, or none of them; one AuditLog row', () => {
  const env = setupEnv();
  const Db = env.context.Db;
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  const contact = { method_id: methodId(env), contact_date: '2026-11-30', outcome: 'Pastor will announce it' };
  // A bad part refuses the whole save.
  const before = Db.readTable('AuditLog').length;
  for (const bad of [{ contact, status_id: 'open' }, { contact, notes: 'x'.repeat(501) }, { contact: { ...contact, method_id: 'cm-nope' }, notes: 'Fine' }, {}]) {
    const r = env.context.orgSave(parent, 'r-s1', { action: 'update', org_id: id, ...bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  assert.equal(Db.readTable('OrgContacts').length, 0);
  assert.equal(Db.readTable('AuditLog').length, before);
  assert.equal(Db.readTable('Organizations')[0].notes, 'Pastor prefers email');
  // A contact on its own moves Claimed to Contacted, as before.
  let r = plain(env.context.orgSave(parent, 'r-s1', { action: 'update', org_id: id, contact }));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.orgs[0].status_id, 'contacted');
  // All three at once.
  r = plain(env.context.orgSave(parent, 'r-s1', { action: 'update', org_id: id, contact: { ...contact, outcome: 'Again' }, status_id: 'sharing', notes: 'Call in March' }));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.orgs[0].status_id, 'sharing');
  assert.equal(r.orgs[0].notes, 'Call in March');
  assert.equal(r.orgs[0].contacts.length, 2);
  const audit = Db.readTable('AuditLog').filter((a) => a.action === 'org_update');
  assert.equal(audit.length, 2);
  assert.match(audit[1].summary, /Contact logged .*Status sharing, Notes changed/);
  assert.doesNotMatch(JSON.stringify(audit), /Again|March|Pastor/);
  // Someone outside the family can't use it either.
  assert.match(env.context.orgSave(env.signIn('robin@example.com'), 'r-s3', { action: 'update', org_id: id, notes: 'Mine' }).message, /Only the family/);
});

test('orgSave update: a repeat with the same request id is saved once; a bad id is refused', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.orgSave(parent, 'r-s1', { action: 'add', org: NEW }).saved;
  const change = { action: 'update', org_id: id, contact: { method_id: methodId(env), contact_date: '2026-11-30', outcome: '' } };
  assert.equal(env.context.orgSave(parent, 'r-s1', change, 'req-0123456789abcdef').ok, true);
  const again = plain(env.context.orgSave(parent, 'r-s1', change, 'req-0123456789abcdef'));
  assert.equal(again.ok, true);
  assert.equal(again.orgs[0].contacts.length, 1, 'the repeat was not logged again');
  assert.equal(env.context.Db.readTable('OrgContacts').length, 1);
  // Another person's same id is their own.
  assert.equal(env.context.orgSave(env.signIn('admin@example.com'), '', change, 'req-0123456789abcdef').ok, true);
  assert.equal(env.context.Db.readTable('OrgContacts').length, 2);
  assert.match(env.context.orgSave(parent, 'r-s1', change, 'bad id!').message, /reload/);
  assert.equal(env.context.Db.readTable('OrgContacts').length, 2);
  assert.equal(env.lock.held, false);
});
