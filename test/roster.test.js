'use strict';
// Tests for roster admin (src/shared/roster.js, src/server/admin.js). Every person and address here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Roster = require('../src/shared/roster.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const ROWS = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_name: 'A', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_name: 'E', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-s1', email: '', first_name: 'Sam', last_name: 'E', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-old', email: 'old@example.com', first_name: 'Oli', last_name: 'D', last_initial: 'D', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'FALSE' },
];
const FAMS = [{ id: 'fam-a', name: 'Evans', active: 'TRUE' }, { id: 'fam-x', name: 'Gone', active: 'FALSE' }];
const NEW = { id: '', first_name: ' Robin ', last_name: 'smith', phone: '', email: 'Robin@Example.com', role: 'parent', family_id: 'fam-a', active: true };
const check = (patch, me = 'r-admin') => Roster.validatePerson({ ...NEW, ...patch }, ROWS, FAMS, me);

test('Roster.validatePerson: cleans a good new person', () => {
  const r = check({});
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { first_name: 'Robin', last_name: 'smith', last_initial: 'S', phone: '', email: 'robin@example.com', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' });
  assert.equal(r.newFamily, '');
  assert.equal(check({ role: 'student', email: '' }).value.is_student, 'TRUE'); // students may have no email
  assert.equal(check({ role: 'admin', family_id: '' }).ok, true); // admins need no family
});

test('Roster.validatePerson: refuses bad input with a plain message', () => {
  const cases = [
    [{ first_name: ' ' }, /first name/], [{ first_name: 'x'.repeat(41) }, /40 letters/],
    [{ last_name: '' }, /last name/], [{ last_name: '7even' }, /start with a letter/], [{ last_name: 'x'.repeat(41) }, /40 letters/],
    [{ phone: 'call me' }, /phone/], [{ phone: '12345' }, /phone/], [{ phone: '1'.repeat(16) }, /phone/],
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
  const me = { id: 'r-admin', first_name: 'Alex', last_name: 'A', last_initial: 'A', email: 'admin@example.com', role: 'admin', family_id: '' };
  assert.match(Roster.validatePerson({ ...me, active: false }, ROWS, FAMS, 'r-admin').message, /yourself inactive/);
  assert.match(Roster.validatePerson({ ...me, role: 'parent', family_id: 'fam-a' }, ROWS, FAMS, 'r-admin').message, /own role/);
  // Another admin (r-pa promoted elsewhere) can't remove the only active admin either.
  const two = ROWS.concat([{ id: 'r-ad2', email: 'ad2@example.com', first_name: 'Bo', last_name: 'B', last_initial: 'B', role: 'admin', family_id: '', active: 'TRUE' }]);
  assert.equal(Roster.validatePerson({ ...me, active: false }, two, FAMS, 'r-ad2').ok, true);
  assert.match(Roster.validatePerson({ ...me, active: false }, ROWS, FAMS, 'r-other').message, /at least one active admin/);
});

test('Roster.validatePerson: a full last name fills the initial, and a phone is optional', () => {
  const r = check({ last_name: '  van der Berg ', phone: ' (218) 555-0100 ' });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.value.last_name, 'van der Berg');
  assert.equal(r.value.last_initial, 'V');
  assert.equal(r.value.phone, '(218) 555-0100');
  assert.equal(check({ phone: '' }).value.phone, '');
});

test('Roster.changedFields: names only the fields that changed', () => {
  const v = check({ id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_name: 'E', last_initial: 'E' }).value;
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
  const r = plain(env.context.rosterSave(admin, { id: 'r-pa', first_name: 'Pat', last_name: 'E', last_initial: 'E', email: 'parent@example.com', role: 'parent', family_id: 'fam-a', active: false }));
  assert.equal(r.ok, true, r.message);
  assert.equal(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'roster_save')[0].summary, 'Changed active; ended 1 sign-in');
  assert.equal(env.context.whoAmI(parent).signedIn, false);
});

test('rosterSave: refuses non-admins, bad input, no-op saves, and self lock-out', () => {
  const env = setupEnv();
  assert.match(env.context.rosterSave(env.signIn('parent@example.com'), NEW).message, /Only an admin/);
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.rosterSave(admin, { ...NEW, email: 'parent@example.com' }).message, /already uses/);
  assert.match(env.context.rosterSave(admin, { id: 'r-pa', first_name: 'Pat', last_name: 'E', last_initial: 'E', email: 'parent@example.com', role: 'parent', family_id: 'fam-a' }).message, /Nothing to save/);
  assert.match(env.context.rosterSave(admin, { id: 'r-admin', first_name: 'Alex', last_name: 'A', last_initial: 'A', email: 'admin@example.com', role: 'admin', family_id: '', active: false }).message, /yourself/);
  assert.match(env.context.rosterSave(admin, 'not an object').message, /first name/);
  assert.equal(env.context.Db.readTable('Roster').length, 4); // nothing was written
});

// PR #16 review fixes.
test('rosterSave: a new email or deactivation ends old sign-ins, for good; your own current one stays', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const admin = env.signIn('admin@example.com');
  const adminOther = env.signIn('admin@example.com'); // the same admin on another device
  const pat = { id: 'r-pa', first_name: 'Pat', last_name: 'E', last_initial: 'E', email: 'parent@example.com', role: 'parent', family_id: 'fam-a' };
  assert.equal(env.context.rosterSave(admin, { ...pat, email: 'pat.new@example.com' }).ok, true);
  assert.equal(env.context.whoAmI(parent).signedIn, false); // the old email's sign-in ended
  // Deactivate and reactivate: a sign-in from before stays ended.
  const parent2 = env.signIn('pat.new@example.com');
  assert.equal(env.context.rosterSave(admin, { ...pat, email: 'pat.new@example.com', active: false }).ok, true);
  assert.equal(env.context.rosterSave(admin, { ...pat, email: 'pat.new@example.com', active: true }).ok, true);
  assert.equal(env.context.whoAmI(parent2).signedIn, false);
  // An admin changing their own email keeps this sign-in; their other device is signed out.
  const me = { id: 'r-admin', first_name: 'Alex', last_name: 'A', last_initial: 'A', email: 'alex@example.com', role: 'admin', family_id: '' };
  assert.equal(env.context.rosterSave(admin, me).ok, true);
  assert.equal(env.context.whoAmI(admin).ok, true);
  assert.equal(env.context.whoAmI(adminOther).signedIn, false);
});

test('rosterSave: an admin made inactive or demoted while waiting for the lock can\u2019t save', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const stale = env.context.Auth.session(admin); // what the gate saw before the lock
  env.context.Db.update('Roster', 'id', 'r-admin', { role: 'parent', family_id: 'fam-a' });
  env.context.Auth.session = () => stale;
  assert.match(env.context.rosterSave(admin, NEW).message, /Only an admin/);
  env.context.Db.update('Roster', 'id', 'r-admin', { active: 'FALSE' });
  assert.equal(env.context.rosterSave(admin, NEW).signedIn, false);
  assert.equal(env.context.Db.readTable('Roster').length, 4); // nothing was written
});

test('Roster.validatePerson: trimmed ids, a kept inactive state, a retired family kept, and admins who can sign in', () => {
  const me = { id: 'r-admin', first_name: 'Alex', last_name: 'A', last_initial: 'A', email: 'admin@example.com', role: 'admin', family_id: '' };
  const two = ROWS.concat([{ id: 'r-ad2', email: 'ad2@example.com', first_name: 'Bo', last_name: 'B', last_initial: 'B', role: 'admin', family_id: '', active: 'TRUE' }]);
  assert.match(Roster.validatePerson({ ...me, active: false }, two, FAMS, ' r-admin ').message, /yourself inactive/);
  const old = { id: 'r-old', first_name: 'Oli', last_name: 'D', last_initial: 'D', email: 'old@example.com', role: 'parent', family_id: 'fam-a' };
  assert.equal(Roster.validatePerson(old, ROWS, FAMS, 'r-admin').value.active, 'FALSE'); // active left out
  const retired = ROWS.concat([{ id: 'r-ret', email: 'ret@example.com', first_name: 'Rae', last_name: 'R', last_initial: 'R', role: 'parent', family_id: 'fam-x', active: 'TRUE' }]);
  const rae = { id: 'r-ret', first_name: 'Rae', last_name: 'R', last_initial: 'R', email: 'ret@example.com', role: 'parent', family_id: 'fam-x', active: false };
  assert.equal(Roster.validatePerson(rae, retired, FAMS, 'r-admin').ok, true);
  assert.match(Roster.validatePerson({ ...NEW, family_id: 'fam-x' }, retired, FAMS, 'r-admin').message, /family/); // new people can't join it
  const noEmail = ROWS.concat([{ id: 'r-ad3', email: '', first_name: 'Cy', last_name: 'C', last_initial: 'C', role: 'admin', family_id: '', active: 'TRUE' }]);
  assert.match(Roster.validatePerson({ ...me, active: false }, noEmail, FAMS, 'r-ad3').message, /at least one active admin/);
});

// PR #16 follow-up review fixes.
test('revokeSessions: saves the expired rows before dropping cached copies', () => {
  const env = setupEnv();
  env.signIn('parent@example.com');
  const admin = env.signIn('admin@example.com');
  const realCache = env.context.CacheService.getScriptCache;
  env.context.CacheService.getScriptCache = () => {
    const c = realCache();
    return { ...c, remove: (k) => { if (/^sess:/.test(k)) env.events.push('remove'); c.remove(k); } };
  };
  env.events.length = 0;
  const pat = { id: 'r-pa', first_name: 'Pat', last_name: 'E', last_initial: 'E', email: 'pat.new@example.com', role: 'parent', family_id: 'fam-a' };
  assert.equal(env.context.rosterSave(admin, pat).ok, true);
  const first = env.events.indexOf('remove');
  assert.ok(first > 0 && env.events[first - 1] === 'flush', `order: ${env.events.join(',')}`);
});

test('rosterSave: a sign-in ended while waiting for the lock can\u2019t save', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const stale = env.context.Auth.session(admin);
  env.context.Db.update('Sessions', 'token_hash', env.context.Auth.sha256Hex(admin), { expires_at: '2026-01-01T00:00:00.000Z' });
  env.context.Auth.session = () => stale;
  assert.equal(env.context.rosterSave(admin, NEW).signedIn, false);
  assert.equal(env.context.Db.readTable('Roster').length, 4);
});

test('rosterSave: an email that differs only in capitals isn\u2019t a change that signs someone out', () => {
  const env = setupEnv();
  env.context.Db.update('Roster', 'id', 'r-pa', { email: 'Parent@Example.com' });
  const parent = env.signIn('parent@example.com');
  const admin = env.signIn('admin@example.com');
  const pat = { id: 'r-pa', first_name: 'Patricia', last_name: 'E', last_initial: 'E', email: 'parent@example.com', role: 'parent', family_id: 'fam-a' };
  assert.equal(env.context.rosterSave(admin, pat).ok, true);
  assert.equal(env.context.whoAmI(parent).ok, true);
});

// PR #45 review: full last names and phones on the server (Tier 2 src/server/admin.js).
test('rosterSave and rosterData: last name and phone are saved and returned; the AuditLog never holds them', () => {
  const env = setupEnv();
  const token = env.signIn('admin@example.com');
  const pat = { id: 'r-pa', first_name: 'Pat', last_name: 'Evans', email: 'parent@example.com', role: 'parent', family_id: 'fam-a' };
  // Add someone with a full last name and a phone.
  const added = plain(env.context.rosterSave(token, { ...NEW, last_name: 'Smithson', phone: '(218) 555-0142' }));
  assert.equal(added.ok, true, added.message);
  const row = added.people.find((p) => p.id === added.saved);
  assert.equal(row.last_name, 'Smithson');
  assert.equal(row.last_initial, 'S');
  assert.equal(row.phone, '(218) 555-0142');
  // A new last name moves the initial; a phone can be added to someone without one.
  const edited = plain(env.context.rosterSave(token, { ...pat, last_name: 'Quill', phone: '218-555-0199' }));
  assert.equal(edited.ok, true, edited.message);
  const p = plain(env.context.rosterData(token)).people.find((x) => x.id === 'r-pa');
  assert.deepEqual([p.last_name, p.last_initial, p.phone], ['Quill', 'Q', '218-555-0199']);
  const stored = env.context.Db.readTable('Roster').find((x) => x.id === 'r-pa');
  assert.deepEqual([stored.last_name, stored.last_initial, stored.phone], ['Quill', 'Q', '218-555-0199']);
  // The AuditLog names the fields that changed, never the values.
  const audit = env.context.Db.readTable('AuditLog').filter((a) => a.action === 'roster_save');
  assert.equal(audit[audit.length - 1].summary, 'Changed last_name, last_initial, phone');
  assert.doesNotMatch(JSON.stringify(audit), /Smithson|Quill|555-0142|555-0199/);
  // Members never get the roster, so a phone can't reach them.
  assert.match(env.context.rosterData(env.signIn('parent@example.com')).message || '', /Only an admin/);
});

test('Roster: a new person must have a role picked (#56)', () => {
  // The server refuses a save with no role, so the form can start with none selected.
  for (const role of ['', undefined]) assert.match(check({ role }).message, /Pick a role/);
  // The Add a person form must not preselect any role for a new person.
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/client/index.html'), 'utf8');
  const line = app.match(/setChip\('rprole',[^)]*\)/);
  assert.ok(line, 'the Add a person form sets its role chip with setChip(\'rprole\', ...)');
  assert.equal(line[0], "setChip('rprole', p ? p.role : '')");
});
