'use strict';
// Saved hubs (speed review 3, Dec 29 2026): a hub is kept for 5 minutes and handed out again only while nothing it is
// built from has changed. Every person and address here is made up (example.com).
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
const ENTRY = {
  first_name: 'Quinn', last_name: 'Newman', email: 'quinn@example.com', phone: '', relationship_id: 'rel-friend',
  judge_type_id: 'jt-community', method_id: 'cm-email', contact_date: '2026-11-30', status_id: 'st-asked', notes: ''
};

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  env.context.Db.append('Families', { id: 'fam-a', name: 'Evans', active: 'TRUE' });
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.verify = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  // Counts whole-tab reads of Invites (the hub's big read).
  const sheet = env.spreadsheet.getSheetByName('Invites');
  const real = sheet.getDataRange.bind(sheet);
  env.invitesReads = 0;
  sheet.getDataRange = () => { env.invitesReads++; return real(); };
  return env;
}

test('hubData: a second call hands out the saved hub without reading the Invites tab again', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  env.context.logInvite(robin, 'r-s3', ENTRY, false, 'req-first-0001');
  const first = plain(env.context.hubData(robin, 'r-s3'));
  const before = env.invitesReads;
  const again = plain(env.context.hubData(robin, 'r-s3'));
  assert.equal(env.invitesReads, before, 'no Invites read');
  assert.deepEqual(again, first);
  assert.equal(again.hub.people.length, 1);
  assert.ok([...env.cache.keys()].some((k) => k.startsWith('hub:v1:')), 'kept in the script cache');
  assert.ok([...env.cache.entries()].filter(([k]) => k.startsWith('hub:v1:')).every(([, v]) => v.startsWith('gz:')), 'gzipped');
});

test('hubData: any save the hub is built from makes the next call build it again', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  const parent = env.verify('parent@example.com');
  env.context.hubData(robin, 'r-s3');
  // Another family's ask changes the data version too (the club numbers on the hub may move).
  env.context.logInvite(parent, 'r-s1', ENTRY, false, 'req-other-0001');
  const before = env.invitesReads;
  env.context.hubData(robin, 'r-s3');
  assert.ok(env.invitesReads > before, 'built again');
  // Robin's own save comes back fresh.
  const r = plain(env.context.logInvite(robin, 'r-s3', { ...ENTRY, email: 'q2@example.com', first_name: 'Ria' }, false, 'req-mine-00001'));
  assert.equal(r.ok, true);
  assert.equal(r.hub.people.length, 1);
  const id = r.hub.people[0].id;
  const u = plain(env.context.updateInvite(robin, 'r-s3', id, { status_id: 'st-interested' }, 'req-upd-000001'));
  assert.equal(u.ok, true);
  assert.equal(plain(env.context.hubData(robin, 'r-s3')).hub.people[0].status_id, 'st-interested');
});

test('hubData: a new sign-in (Sessions) or log line leaves saved hubs as they are', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  env.context.hubData(robin, 'r-s3');
  const version = env.context.Db.dataVersion();
  env.verify('parent@example.com');
  env.context.Db.append('AuditLog', { at: 'x', actor_id: 'r-admin', action: 'test', table: 'Invites', row_id: '', summary: '' });
  assert.equal(env.context.Db.dataVersion(), version);
  const before = env.invitesReads;
  env.context.hubData(robin, 'r-s3');
  assert.equal(env.invitesReads, before);
});

test('hubData: each signed-in person gets their own copy, and the checks run every time', () => {
  const env = setupEnv();
  const parent = env.verify('parent@example.com');
  const admin = env.verify('admin@example.com');
  const asParent = plain(env.context.hubData(parent, 'r-s1'));
  const asAdmin = plain(env.context.hubData(admin, 'r-s1'));
  assert.equal(asParent.credit_choices, undefined);
  assert.ok(Array.isArray(asAdmin.credit_choices), 'the admin copy has the admin-only list');
  assert.equal(plain(env.context.hubData(parent, 'r-s1')).credit_choices, undefined, 'still the parent copy');
  // Another family's student: refused, even though a saved copy exists for someone else.
  assert.equal(plain(env.context.hubData(parent, 'r-s3')).ok, false);
  // Made inactive by an admin: the next call is signed out, never the saved hub.
  env.context.Db.update('Roster', 'id', 'r-pa', { active: 'FALSE' });
  assert.deepEqual(plain(env.context.hubData(parent, 'r-s1')), { ok: false, signedIn: false });
});

test('hubData: a saved hub from yesterday is built again', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  env.context.hubData(robin, 'r-s3');
  env.context.authNow_ = () => Date.UTC(2026, 11, 1, 18, 0, 0);
  const before = env.invitesReads;
  const h = plain(env.context.hubData(robin, 'r-s3'));
  assert.ok(env.invitesReads > before);
  assert.equal(h.today, '2026-12-01');
});

test('hubData: a damaged or missing saved hub is simply built again', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  const first = plain(env.context.hubData(robin, 'r-s3'));
  for (const k of [...env.cache.keys()]) if (k.startsWith('hub:v1:')) env.cache.set(k, 'gz:not-gzip');
  assert.deepEqual(plain(env.context.hubData(robin, 'r-s3')), first);
  env.cache.delete('data-ver:v1'); // the version itself expired
  const before = env.invitesReads;
  assert.deepEqual(plain(env.context.hubData(robin, 'r-s3')), first);
  assert.ok(env.invitesReads > before, 'a new version never matches an old copy');
});

test('Db: the data version moves only after the write is flushed, before the lock is let go', () => {
  const env = setupEnv();
  const order = [];
  const realCache = env.context.CacheService.getScriptCache;
  env.context.CacheService.getScriptCache = () => {
    const c = realCache();
    return { ...c, put: (k, v, t) => { if (k === 'data-ver:v1') order.push('version'); return c.put(k, v, t); } };
  };
  const realFlush = env.context.SpreadsheetApp.flush;
  env.context.SpreadsheetApp.flush = () => { order.push('flush'); return realFlush(); };
  const realLock = env.context.LockService.getScriptLock;
  env.context.LockService.getScriptLock = () => { const l = realLock(); return { ...l, waitLock: l.waitLock, releaseLock: () => { order.push('release'); l.releaseLock(); } }; };
  env.context.Db.append('Contacts', { id: 'ct-x', invite_id: 'i-x', method_id: 'cm-email', contact_date: '2026-11-30' });
  assert.deepEqual(order, ['flush', 'version', 'release']);
});

// Review of PR 114: rows read before another person's save must never be saved under the version that save made.
test('hubData: a save elsewhere between reading the session and building leaves no saved hub that looks current', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  env.context.Db.forgetAll(); // one request: the session (and its roster) is read first…
  const s = env.context.Auth.session(robin);
  env.cache.set('data-ver:v1', 'someone-else-saved'); // …then an admin saves the roster…
  env.context.InvitesApi.hubFor(s, 'r-s3'); // …then the hub is built from the roster read before it
  const before = env.invitesReads;
  env.context.hubData(robin, 'r-s3');
  assert.ok(env.invitesReads > before, 'built again from the new rows');
});

test('logInvite: a save elsewhere right after this one leaves no saved hub that looks current', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  const realLock = env.context.LockService.getScriptLock;
  // Someone else saves the moment each lock is let go.
  env.context.LockService.getScriptLock = () => {
    const l = realLock();
    return { ...l, waitLock: l.waitLock, releaseLock: () => { l.releaseLock(); env.cache.set('data-ver:v1', 'someone-else-saved'); } };
  };
  env.context.logInvite(robin, 'r-s3', ENTRY, false, 'req-race-00001');
  env.context.LockService.getScriptLock = realLock;
  const before = env.invitesReads;
  env.context.hubData(robin, 'r-s3');
  assert.ok(env.invitesReads > before, 'built again from the new rows');
});

test('logInvite: its own save is saved under its own version, so the next open reuses it', () => {
  const env = setupEnv();
  const robin = env.verify('robin@example.com');
  env.context.logInvite(robin, 'r-s3', ENTRY, false, 'req-own-000001');
  const before = env.invitesReads;
  assert.equal(plain(env.context.hubData(robin, 'r-s3')).hub.people.length, 1);
  assert.equal(env.invitesReads, before, 'no Invites read');
});
