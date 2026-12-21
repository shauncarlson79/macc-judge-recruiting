'use strict';
// Tests for invites and the recruiter hub (src/shared/invites.js, src/server/invites.js).
// Every person and address here is made up (example.com, 555 numbers).
const test = require('node:test');
const assert = require('node:assert/strict');
const Invites = require('../src/shared/invites.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const row = (id, extra = {}) => ({ id, label: id, sort: '1', active: 'TRUE', ...extra });
const LOOKUPS = {
  judgeTypes: [row('jt-community'), row('jt-old', { active: 'FALSE' })],
  relationships: [row('rel-church')],
  methods: [row('cm-phone-call')],
  statuses: [row('st-asked', { stage: 'asked' }), row('st-said-yes', { stage: 'said_yes' }), row('st-registered', { stage: 'registered' })],
};
const GOOD = {
  first_name: '  Maria ', last_name: 'Lopez', email: 'Maria@Example.com', phone: '(555) 010-2000',
  relationship_id: 'rel-church', judge_type_id: 'jt-community', method_id: 'cm-phone-call',
  status_id: 'st-asked', contact_date: '2026-11-30', notes: '',
};
const check = (patch) => Invites.validateNew({ ...GOOD, ...patch }, LOOKUPS, '2026-11-30', '2026-11-01');

test('Invites.validateNew: cleans good input', () => {
  const r = check({});
  assert.equal(r.ok, true);
  assert.equal(r.value.first_name, 'Maria');
  assert.equal(r.value.email, 'maria@example.com');
});

test('Invites.validateNew: refuses bad input with a plain message', () => {
  const cases = [
    [{ first_name: '' }, /first and last name/], [{ last_name: ' ' }, /first and last name/],
    [{ first_name: 'x'.repeat(61) }, /60 letters/], [{ email: 'not-an-email' }, /email/],
    [{ phone: '12' }, /phone/], [{ phone: 'call me' }, /phone/], [{ relationship_id: 'rel-x' }, /know them/],
    [{ judge_type_id: 'jt-old' }, /judge type/], [{ method_id: '' }, /how you asked/],
    [{ status_id: 'st-registered' }, /where things stand/], [{ contact_date: '2026-12-01' }, /future/],
    [{ contact_date: '2026-10-31' }, /before recruiting/], [{ contact_date: '2026-02-30' }, /date you asked/],
    [{ notes: 'x'.repeat(501) }, /500/],
  ];
  cases.forEach(([patch, msg]) => assert.match(check(patch).message, msg, JSON.stringify(patch)));
  assert.equal(Invites.validateNew(null, LOOKUPS, '2026-11-30', '2026-11-01').ok, false);
});

test('Invites.findDuplicate: matches on name, email, or phone and reports only the earliest date', () => {
  const club = [
    { first_name: 'MARIA', last_name: 'lopez', email: '', phone: '', created_at: '2026-11-20T10:00:00Z', entered_by_id: 'r-x' },
    { first_name: 'M', last_name: 'L', email: 'maria@example.com', phone: '', created_at: '2026-11-10T10:00:00Z' },
  ];
  assert.deepEqual(plain(Invites.findDuplicate(check({}).value, club)), { date: '2026-11-10' });
  assert.deepEqual(plain(Invites.findDuplicate({ first_name: 'Ann', last_name: 'Bee', phone: '+1 555 010 2000' },
    [{ first_name: 'Z', last_name: 'Z', phone: '555-010-2000', created_at: '2026-11-05T18:00:00Z' }])), { date: '2026-11-05' });
  assert.equal(Invites.findDuplicate({ first_name: 'Ann', last_name: 'Bee', email: '', phone: '' }, club), null);
});

test('Invites.hub: counts, lists, and the next step', () => {
  const st = LOOKUPS.statuses;
  const goals = { judgesPerStudent: 4, asksPerStudent: 5 };
  assert.equal(Invites.hub([], [], st, goals, '2026-11-30').next.kind, 'first');
  const invites = [
    { id: 'i1', first_name: 'A', last_name: 'A', status_id: 'st-asked', created_at: '2026-11-10T00:00:00Z' },
    { id: 'i2', first_name: 'B', last_name: 'B', status_id: 'st-asked', created_at: '2026-11-28T00:00:00Z' },
    { id: 'i3', first_name: 'C', last_name: 'C', status_id: 'st-registered', created_at: '2026-11-12T00:00:00Z' },
  ];
  const contacts = [
    { invite_id: 'i1', contact_date: '2026-11-10' }, { invite_id: 'i2', contact_date: '2026-11-28' },
    { invite_id: 'i3', contact_date: '2026-11-12' }, { invite_id: 'other', contact_date: '2026-11-29' },
  ];
  const h = Invites.hub(invites, contacts, st, goals, '2026-11-30');
  assert.deepEqual(plain(h.counts), { asks: 3, said_yes: 1, registered: 1, declined: 0, not_counted: 0 });
  assert.deepEqual(plain(h.next), { kind: 'follow_up', count: 1 }); // i1 last contacted 20 days ago
  assert.deepEqual(h.people.map((p) => p.id), ['i2', 'i3', 'i1']); // most recent contact first
  invites.push({ id: 'i4', first_name: 'D', last_name: 'D', status_id: 'st-said-yes', created_at: '2026-11-29T00:00:00Z' });
  assert.deepEqual(plain(Invites.hub(invites, contacts, st, goals, '2026-11-30').next), { kind: 'send_link', count: 1 });
});

// Server calls, against the in-memory fake.
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-s1', email: '', first_name: 'Sam', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-s3', email: 'robin@example.com', first_name: 'Robin', last_initial: 'S', role: 'student', family_id: 'fam-b', is_student: 'TRUE', active: 'TRUE' },
];
const ENTRY = {
  first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', phone: '',
  relationship_id: 'rel-church', judge_type_id: 'jt-community', method_id: 'cm-phone-call',
  status_id: 'st-asked', contact_date: '2026-11-30', notes: 'Met at church',
};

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

test('hubData: lookups, goals, and an empty hub for a new student', () => {
  const env = setupEnv();
  const h = plain(env.context.hubData(env.signIn('parent@example.com'), 'r-s1'));
  assert.equal(h.ok, true);
  assert.equal(h.actor.first_name, 'Sam');
  assert.ok(h.lookups.relationships.some((r) => r.id === 'rel-church'));
  assert.ok(h.lookups.statuses.every((r) => r.stage));
  assert.equal(h.hub.next.kind, 'first');
  assert.ok(h.hub.goals.asksPerStudent > 0);
  assert.equal(h.club.need, 356);
});

test('hubData and logInvite: only for people you may act for', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  assert.deepEqual(plain(env.context.hubData('', 'r-s1')), { ok: false, signedIn: false });
  assert.match(env.context.hubData(parent, 'r-s3').message, /can.t log invites/);
  assert.match(env.context.logInvite(parent, 'r-s3', ENTRY).message, /can.t log invites/);
  const robin = env.signIn('robin@example.com');
  assert.match(env.context.logInvite(robin, 'r-s1', ENTRY).message, /can.t log invites/);
  assert.equal(env.context.logInvite(robin, 'r-s3', ENTRY).ok, true);
  assert.equal(env.context.hubData(env.signIn('admin@example.com'), 'r-s3').hub.counts.asks, 1);
  assert.equal(env.context.Db.readTable('Invites').length, 1);
});

test('logInvite: saves the invite and first contact, records who entered it, and audits without contact details', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const r = plain(env.context.logInvite(parent, 'r-s1', ENTRY));
  assert.equal(r.ok, true);
  assert.equal(r.hub.counts.asks, 1);
  assert.equal(r.hub.people[0].email, 'maria@example.com');
  const [inv] = plain(env.context.Db.readTable('Invites'));
  assert.equal(inv.credited_to_id, 'r-s1');
  assert.equal(inv.entered_by_id, 'r-pa');
  assert.equal(inv.id, r.saved);
  const [ct] = plain(env.context.Db.readTable('Contacts'));
  assert.deepEqual([ct.invite_id, ct.method_id, ct.contact_date, ct.entered_by_id], [inv.id, 'cm-phone-call', '2026-11-30', 'r-pa']);
  const audit = JSON.stringify(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'invite_log'));
  assert.doesNotMatch(audit, /maria|Lopez|church/i);
  assert.match(env.context.logInvite(parent, 'r-s1', { ...ENTRY, contact_date: '2026-12-25' }).message, /future/);
});

test('logInvite: warns about a person the club already invited, without saying who, and saves on confirm', () => {
  const env = setupEnv();
  env.context.logInvite(env.signIn('robin@example.com'), 'r-s3', ENTRY);
  const parent = env.signIn('parent@example.com');
  const warn = plain(env.context.logInvite(parent, 'r-s1', { ...ENTRY, email: 'MARIA@example.com', first_name: 'M' }));
  assert.deepEqual(warn, { ok: false, duplicate: { date: '2026-11-30' } });
  assert.equal(env.context.Db.readTable('Invites').length, 1);
  assert.equal(env.context.logInvite(parent, 'r-s1', ENTRY, true).ok, true);
  assert.equal(env.context.Db.readTable('Invites').length, 2);
  assert.match(env.context.Db.readTable('AuditLog').at(-1).summary, /confirmed after duplicate warning/);
});

test('updateInvite: changes status and adds follow-ups without adding asks; refuses other students’ invites', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.logInvite(parent, 'r-s1', ENTRY).saved;
  const r = plain(env.context.updateInvite(parent, 'r-s1', id, {
    status_id: 'st-said-yes', follow_up: { method_id: 'cm-text', contact_date: '2026-11-30', outcome: 'Will sign up tonight' },
  }));
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.hub.counts), { asks: 1, said_yes: 1, registered: 0, declined: 0, not_counted: 0 });
  assert.equal(r.hub.people[0].contacts, 2);
  assert.equal(r.hub.next.kind, 'send_link');
  assert.match(env.context.updateInvite(parent, 'r-s1', id, {}).message, /Nothing to save/);
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { status_id: 'st-nope' }).message, /where things stand/);
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { follow_up: { method_id: 'cm-text', contact_date: 'soon' } }).message, /date/);
  const robin = env.signIn('robin@example.com');
  assert.match(env.context.updateInvite(robin, 'r-s3', id, { status_id: 'st-declined' }).message, /wasn.t found/);
  assert.match(env.context.updateInvite(robin, 'r-s1', id, { status_id: 'st-declined' }).message, /can.t log invites/);
  assert.equal(env.context.Db.readTable('Invites')[0].status_id, 'st-said-yes');
  assert.equal(env.lock.held, false);
});

// Review fixes (Gemini review on PR #11)
test('Invites.validateNew: prototype names, arrays, and over-long phones are refused; ids come from the lookup', () => {
  assert.match(check({ relationship_id: 'toString' }).message, /know them/);
  assert.match(check({ judge_type_id: 'constructor' }).message, /judge type/);
  assert.match(check({ method_id: 'valueOf' }).message, /how you asked/);
  assert.match(check({ status_id: ['st-asked'] }).message, /where things stand/);
  assert.match(check({ phone: '5550100' + '('.repeat(40) }).message, /phone/);
  assert.match(Invites.validateFollowUp({ method_id: 'toString', contact_date: '2026-11-30' }, LOOKUPS.methods, '2026-11-30', '2026-11-01').message, /followed up/);
});

test('Invites: dates are Central time, and a row with no date never hides a real one', () => {
  const evening = [{ first_name: 'Maria', last_name: 'Lopez', created_at: '2026-12-01T01:00:00.000Z' }]; // 7 PM Nov 30 in Central time
  assert.deepEqual(plain(Invites.findDuplicate(check({}).value, evening, 'America/Chicago')), { date: '2026-11-30' });
  const mixed = [{ first_name: 'Maria', last_name: 'Lopez', created_at: '2026-11-10T18:00:00Z' }, { first_name: 'Maria', last_name: 'Lopez', created_at: '' }];
  assert.deepEqual(plain(Invites.findDuplicate(check({}).value, mixed)), { date: '2026-11-10' });
  assert.deepEqual(plain(Invites.findDuplicate(check({}).value, [mixed[1]])), { date: '' });
  const h = Invites.hub([{ id: 'i1', first_name: 'A', last_name: 'A', status_id: 'st-asked', created_at: '2026-12-01T01:00:00.000Z' }], [], LOOKUPS.statuses, {}, '2026-11-30');
  assert.equal(h.people[0].logged, '2026-11-30');
});

test('Invites.hub: current parents are listed but left out of goal numbers', () => {
  const types = [row('jt-community'), row('jt-current-parent', { counts_toward_goal: 'FALSE' })];
  const invites = [
    { id: 'i1', first_name: 'P', last_name: 'P', status_id: 'st-said-yes', judge_type_id: 'jt-current-parent', created_at: '2026-11-29T18:00:00Z' },
    { id: 'i2', first_name: 'C', last_name: 'C', status_id: 'st-asked', judge_type_id: 'jt-community', created_at: '2026-11-29T18:00:00Z' },
  ];
  const h = Invites.hub(invites, [], LOOKUPS.statuses, {}, '2026-11-30', types);
  assert.deepEqual(plain(h.counts), { asks: 1, said_yes: 0, registered: 0, declined: 0, not_counted: 1 });
  assert.deepEqual(h.people.map((p) => [p.id, p.counts_toward_goal]).sort(), [['i1', false], ['i2', true]]);
});

test('updateInvite: a blank invite id or a row that can no longer be updated is refused with nothing written', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  env.context.Db.append('Invites', { id: '', first_name: 'X', last_name: 'Y', status_id: 'st-asked', credited_to_id: 'r-s1' });
  assert.match(env.context.updateInvite(parent, 'r-s1', '', { status_id: 'st-said-yes' }).message, /wasn.t found/);
  assert.match(env.context.updateInvite(parent, 'r-s1', '   ', { status_id: 'st-said-yes' }).message, /wasn.t found/);
  assert.equal(env.context.Db.readTable('Contacts').length, 0);
  assert.equal(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'invite_update').length, 0);
  const h = plain(env.context.hubData(parent, 'r-s1'));
  assert.equal(env.context.Db.readTable('JudgeTypes').length > 0, true);
  assert.equal(h.lookups.judgeTypes.find((t) => t.id === 'jt-current-parent').counts_toward_goal, false);
});

// Review fixes (Gemini re-review 1 on PR #11)
test('Invites.hub: retiring a judge type does not change how its old invites count', () => {
  const retired = [row('jt-current-parent', { counts_toward_goal: ' FALSE ', active: 'FALSE' })];
  const h = Invites.hub([{ id: 'i1', first_name: 'P', last_name: 'P', status_id: 'st-asked', judge_type_id: 'jt-current-parent' }], [], LOOKUPS.statuses, {}, '2026-11-30', retired);
  assert.equal(h.counts.asks, 0);
  assert.equal(h.counts.not_counted, 1);
});

test('updateInvite: checks the same row it updates when ids differ only by spaces', () => {
  const env = setupEnv();
  const { Db } = env.context;
  Db.append('Invites', { id: 'inv-1', first_name: 'B', last_name: 'B', status_id: 'st-asked', credited_to_id: 'r-s3' });
  Db.append('Invites', { id: ' inv-1 ', first_name: 'A', last_name: 'A', status_id: 'st-asked', credited_to_id: 'r-s1' });
  const parent = env.signIn('parent@example.com');
  assert.match(env.context.updateInvite(parent, 'r-s1', ' inv-1 ', { status_id: 'st-declined' }).message, /wasn.t found/);
  assert.deepEqual(Db.readTable('Invites').map((r) => r.status_id), ['st-asked', 'st-asked']);
});

// Deferred from PR #11 re-review 2 (Owner chose to carry these into 1d-3)
test('Invites.hub: a judge type id with stray spaces still finds its type', () => {
  const types = [row('jt-current-parent', { counts_toward_goal: 'FALSE' })];
  const h = Invites.hub([{ id: 'i1', first_name: 'P', last_name: 'P', status_id: 'st-asked', judge_type_id: ' jt-current-parent ' }], [], LOOKUPS.statuses, {}, '2026-11-30', types);
  assert.equal(h.counts.not_counted, 1);
});

test('updateInvite: a follow-up on a row whose id has stray spaces shows in the hub', () => {
  const env = setupEnv();
  env.context.Db.append('Invites', { id: ' inv-9 ', first_name: 'A', last_name: 'A', status_id: 'st-asked', credited_to_id: 'r-s1', created_at: '2026-11-20T18:00:00Z' });
  const parent = env.signIn('parent@example.com');
  const r = plain(env.context.updateInvite(parent, 'r-s1', 'inv-9', { follow_up: { method_id: 'cm-text', contact_date: '2026-11-30' } }));
  assert.equal(r.ok, true);
  assert.equal(r.hub.people[0].contacts, 1);
  assert.equal(r.hub.people[0].last_contact, '2026-11-30');
});

// Registered is the club's to set (Owner decision, Dec 6): members can't pick it or change it once confirmed.
test('updateInvite: only an admin may set Registered; members can follow up but not change a confirmed invite', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const admin = env.signIn('admin@example.com');
  const id = env.context.logInvite(parent, 'r-s1', ENTRY).saved;
  assert.equal(plain(env.context.hubData(parent, 'r-s1')).can_confirm, false);
  assert.equal(plain(env.context.hubData(admin, 'r-s1')).can_confirm, true);
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { status_id: 'st-registered' }).message, /Only the club/);
  assert.equal(env.context.Db.readTable('Invites')[0].status_id, 'st-asked');
  const r = plain(env.context.updateInvite(admin, 'r-s1', id, { status_id: 'st-registered' }));
  assert.equal(r.ok, true);
  assert.equal(r.hub.counts.registered, 1);
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { status_id: 'st-declined' }).message, /club confirmed/);
  const f = plain(env.context.updateInvite(parent, 'r-s1', id, { follow_up: { method_id: 'cm-text', contact_date: '2026-11-30', outcome: 'Thanks!' } }));
  assert.equal(f.ok, true);
  assert.equal(env.context.Db.readTable('Invites')[0].status_id, 'st-registered');
  assert.equal(env.context.updateInvite(admin, 'r-s1', id, { status_id: 'st-said-yes' }).ok, true);
  assert.equal(env.lock.held, false);
});

// Gemini review on PR #39: hand-edited cells with stray spaces or capitals must not open the Registered lock.
test('updateInvite: the Registered checks ignore stray spaces and capitals in sheet cells', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.logInvite(parent, 'r-s1', ENTRY).saved;
  env.context.Db.update('Statuses', 'id', 'st-registered', { stage: ' Registered ' });
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { status_id: 'st-registered' }).message, /Only the club/);
  const h = plain(env.context.hubData(parent, 'r-s1'));
  assert.equal(h.lookups.statuses.find((s) => s.id === 'st-registered').stage, 'registered');
  env.context.Db.update('Invites', 'id', id, { status_id: ' st-registered ' });
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { status_id: 'st-declined' }).message, /club confirmed/);
  assert.equal(env.lock.held, false);
});

// Person page (Dec 6): follow-up history with "What happened?" notes, and an editable main Note.
test('updateInvite: edits the Note and the hub lists contacts newest first with their notes', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = env.context.logInvite(parent, 'r-s1', ENTRY).saved;
  env.context.updateInvite(parent, 'r-s1', id, { follow_up: { method_id: 'cm-text', contact_date: '2026-11-30', outcome: 'Will sign up tonight' } });
  const r = plain(env.context.updateInvite(parent, 'r-s1', id, { notes: '  Prefers texts  ' }));
  assert.equal(r.ok, true);
  const p = r.hub.people[0];
  assert.equal(p.notes, 'Prefers texts');
  assert.equal(p.history.length, 2);
  assert.equal(p.history[0].outcome, 'Will sign up tonight');
  assert.equal(p.history[1].outcome, '');
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { notes: 'x'.repeat(501) }).message, /500 characters/);
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { notes: 5 }).message, /can.t be saved/);
  const audit = env.context.Db.readTable('AuditLog').filter((a) => a.action === 'invite_update').at(-1);
  assert.equal(audit.summary, 'Note edited');
  assert.equal(env.lock.held, false);
});

// Hub tiles (issue 59): the Club row gets total asks against the ask goal, and registered slots against the club target.
test('hubData: club totals for the hub tiles', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  env.context.logInvite(env.signIn('robin@example.com'), 'r-s3', { ...ENTRY, email: 'other@example.com', first_name: 'Other' });
  env.cache.clear && env.cache.clear();
  env.context.Db.forgetAll();
  const c = plain(env.context.hubData(parent, 'r-s1')).club;
  assert.equal(c.asks, 2);
  assert.ok(c.ask_goal > 0);
  assert.equal(c.slot_goal, 380, 'the club target, in slots');
  assert.equal(c.judge_goal, undefined, 'goals are in slots, not judges');
  assert.equal(c.judges, null, 'no NCFCA judges count entered yet');
});

test('hubData: a parent recruiting as themselves sees only their own family’s students', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  env.context.logInvite(env.signIn('robin@example.com'), 'r-s3', { ...ENTRY, email: 'other@example.com', first_name: 'Other' });
  env.context.Db.update('Roster', 'id', 'r-s1', { last_name: ' Evans ' }); // family cards show full names (RFC #67)
  env.context.Db.forgetAll();
  const fam = plain(env.context.hubData(parent, 'r-pa')).family;
  assert.deepEqual(fam, [{ id: 'r-s1', first_name: 'Sam', last_initial: 'E', last_name: 'Evans', asks: 1, said_yes: 0, judges: 0, slots: 0, no_slots: [] }]);
  // Recruiting as a student, or signed in as a student, there is no family section.
  assert.equal(plain(env.context.hubData(parent, 'r-s1')).family, undefined);
  assert.equal(plain(env.context.hubData(env.signIn('robin@example.com'), 'r-s3')).family, undefined);
});

test('hubData: a parent recruiting as Me gets each family student\u2019s asks for the lists, apart from their own counts (Owner, Dec 20 2026)', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  env.context.logInvite(parent, 'r-pa', { ...ENTRY, email: 'mine@example.com', first_name: 'Mine' });
  env.context.logInvite(env.signIn('robin@example.com'), 'r-s3', { ...ENTRY, email: 'other@example.com', first_name: 'Other' });
  const sam = env.context.Db.readTable('Invites').filter((r) => r.credited_to_id === 'r-s1')[0];
  env.context.updateInvite(parent, 'r-s1', sam.id, { follow_up: { method_id: 'cm-phone-call', contact_date: '2026-11-30', outcome: 'Left a message' } });
  env.context.Db.forgetAll();
  const h = plain(env.context.hubData(parent, 'r-pa'));
  assert.deepEqual(h.hub.people.map((p) => p.first_name), ['Mine'], 'the parent\u2019s own list and counts stay their own');
  assert.equal(h.hub.counts.asks, 1);
  assert.equal(h.family_asks.length, 1);
  assert.deepEqual(h.family_asks[0].actor, { id: 'r-s1', first_name: 'Sam', last_initial: 'E', last_name: '', role: 'student' });
  const p = h.family_asks[0].hub.people;
  assert.deepEqual(p.map((x) => [x.first_name, x.email, x.contacts]), [['Maria', 'maria@example.com', 2]], 'Sam\u2019s ask, with its follow-up');
  assert.equal(p[0].history[0].outcome, 'Left a message');
  assert.equal(JSON.stringify(h.family_asks).indexOf('other@example.com'), -1, 'never another family\u2019s asks');
  // Recruiting as a student, or signed in as one, there are no family asks.
  assert.equal(plain(env.context.hubData(parent, 'r-s1')).family_asks, undefined);
  assert.equal(plain(env.context.hubData(env.signIn('robin@example.com'), 'r-s3')).family_asks, undefined);
  // A family student's ask is updated with that student as the actor, which a parent may already do.
  assert.equal(env.context.updateInvite(parent, 'r-s1', sam.id, { notes: 'Call after 5' }).ok, true);
  assert.match(env.context.updateInvite(parent, 'r-pa', sam.id, { notes: 'x' }).message, /wasn.t found/);
});

test('hubData: family asks carry their Registered slot counts into the hub (Owner, Dec 20 2026)', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  const inv = env.context.Db.readTable('Invites')[0];
  env.context.Db.update('Invites', 'id', inv.id, { status_id: 'st-registered' });
  env.context.Db.append('RegisteredJudges', { id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', phone: '', slots: '4', active: 'TRUE' });
  env.context.Db.forgetAll();
  const h = plain(env.context.hubData(parent, 'r-pa'));
  assert.equal(h.family_asks[0].hub.people[0].stage, 'registered');
  assert.equal(h.slot_counts[inv.id], 4);
});

test('updateInvite credit_to: a parent moves an ask within the family, never to another family (Owner, Dec 20 2026)', () => {
  const env = setupEnv();
  env.context.Db.append('Roster', { id: 'r-s2', email: '', first_name: 'Sky', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' });
  env.context.Db.forgetAll();
  const parent = env.signIn('parent@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  const id = env.context.Db.readTable('Invites')[0].id;
  // To another family, to an admin, or to nobody: refused, and nothing changes.
  ['r-s3', 'r-admin', 'nobody', '', 7].forEach((to) => {
    assert.match(env.context.updateInvite(parent, 'r-s1', id, { credit_to: to }).message, /Pick someone/, String(to));
  });
  const r = plain(env.context.updateInvite(parent, 'r-s1', id, { credit_to: 'r-s2', notes: 'Moved' }));
  assert.equal(r.ok, true);
  assert.equal(r.actor.id, 'r-s1', 'the answer is the hub it was saved from');
  assert.deepEqual(r.hub.people, [], 'gone from Sam');
  const inv = env.context.Db.readTable('Invites')[0];
  assert.equal(inv.credited_to_id, 'r-s2');
  assert.equal(inv.notes, 'Moved');
  assert.equal(inv.entered_by_id, 'r-pa', 'who logged it stays the same');
  assert.equal(plain(env.context.hubData(parent, 'r-s2')).hub.people[0].contacts, 1, 'the contacts move with it');
  const audit = env.context.Db.readTable('AuditLog').filter((a) => a.action === 'invite_update').pop();
  assert.match(audit.summary, /Credit moved from r-s1 to r-s2/);
  assert.equal(audit.summary.indexOf('Maria'), -1, 'no names in the AuditLog');
  // Saved as Sam now, it looks missing; and to the parent themselves works too.
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { credit_to: 'r-pa' }).message, /wasn.t found/);
  assert.equal(env.context.updateInvite(parent, 'r-s2', id, { credit_to: 'r-pa' }).ok, true);
  assert.equal(env.context.Db.readTable('Invites')[0].credited_to_id, 'r-pa');
  // A student can't move their own ask to anyone else.
  const robin = env.signIn('robin@example.com');
  env.context.logInvite(robin, 'r-s3', { ...ENTRY, email: 'other@example.com', first_name: 'Other' });
  const theirs = env.context.Db.readTable('Invites').filter((x) => x.credited_to_id === 'r-s3')[0].id;
  assert.match(env.context.updateInvite(robin, 'r-s3', theirs, { credit_to: 'r-s1' }).message, /Pick someone/);
});

test('updateInvite credit_to: only an admin moves a Registered ask, and its judge moves with it (Owner, Dec 20 2026)', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const admin = env.signIn('admin@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  const id = env.context.Db.readTable('Invites')[0].id;
  env.context.Db.update('Invites', 'id', id, { status_id: 'st-registered' });
  env.context.Db.append('RegisteredJudges', { id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', phone: '', slots: '4', referred_by_text: 'Sam E.', active: 'TRUE' });
  env.context.Db.append('Matches', { registered_judge_id: 'rj-1', invite_id: id, credited_to_id: 'r-s1', method: 'auto', decided_by_id: '', decided_at: '2026-11-29T00:00:00Z' });
  env.context.Db.forgetAll();
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { credit_to: 'r-pa' }).message, /only the club can change who gets credit/);
  assert.equal(env.context.Db.readTable('Invites')[0].credited_to_id, 'r-s1');
  // The admin can move it to anyone, another family included.
  const r = plain(env.context.updateInvite(admin, 'r-s1', id, { credit_to: 'r-s3' }));
  assert.equal(r.ok, true);
  assert.equal(env.context.Db.readTable('Invites')[0].credited_to_id, 'r-s3');
  const m = env.context.Db.readTable('Matches')[0];
  assert.deepEqual([m.credited_to_id, m.method, m.decided_by_id, m.invite_id], ['r-s3', 'manual', 'r-admin', id]);
  assert.match(env.context.Db.readTable('RegisteredJudges')[0].referred_by_text, /^Robin/);
  assert.match(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'invite_update').pop().summary, /with 1 judge/);
  // An admin's hub carries everyone they may move an ask to (never an admin).
  const h = plain(env.context.hubData(admin, 'r-s3'));
  assert.deepEqual(h.credit_choices.map((c) => c.id).sort(), ['r-pa', 'r-s1', 'r-s3']);
  assert.equal(plain(env.context.hubData(parent, 'r-s1')).credit_choices, undefined, 'only admins get the whole club');
});

test('updateInvite credit_to: a judge still linked to an ask keeps a parent out; a removed judge stays put (Owner, Dec 20 2026)', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const admin = env.signIn('admin@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  const id = env.context.Db.readTable('Invites')[0].id;
  // Linked to a judge on the list, but the status isn't Registered (say an admin changed it back).
  env.context.Db.append('RegisteredJudges', { id: 'rj-1', first_name: 'Maria', last_name: 'Lopez', email: 'maria@example.com', phone: '', slots: '4', referred_by_text: 'Sam E.', active: 'TRUE' });
  env.context.Db.append('RegisteredJudges', { id: 'rj-2', first_name: 'Gone', last_name: 'Judge', email: 'gone@example.com', phone: '', slots: '2', referred_by_text: 'Sam E.', active: 'FALSE' });
  env.context.Db.append('Matches', { registered_judge_id: 'rj-1', invite_id: id, credited_to_id: 'r-s1', method: 'auto', decided_by_id: '', decided_at: '2026-11-29T00:00:00Z' });
  env.context.Db.append('Matches', { registered_judge_id: 'rj-2', invite_id: id, credited_to_id: 'r-s1', method: 'auto', decided_by_id: '', decided_at: '2026-11-29T00:00:00Z' });
  env.context.Db.forgetAll();
  assert.match(env.context.updateInvite(parent, 'r-s1', id, { credit_to: 'r-pa' }).message, /only the club can change who gets credit/);
  assert.equal(env.context.Db.readTable('Matches')[0].credited_to_id, 'r-s1');
  // The admin's move takes the judge on the list, never the removed one.
  assert.equal(plain(env.context.updateInvite(admin, 'r-s1', id, { credit_to: 'r-s3' })).ok, true);
  const m = env.context.Db.readTable('Matches');
  assert.deepEqual(m.map((x) => x.credited_to_id), ['r-s3', 'r-s1']);
  assert.equal(env.context.Db.readTable('RegisteredJudges')[1].referred_by_text, 'Sam E.');
  assert.match(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'invite_update').pop().summary, /with 1 judge\(s\)/);
  // With only the removed judge left on it, a parent may move the ask again.
  assert.equal(plain(env.context.updateInvite(admin, 'r-s3', id, { credit_to: 'r-s1' })).ok, true);
  env.context.Db.update('Matches', 'registered_judge_id', 'rj-1', { invite_id: 'other' });
  env.context.Db.forgetAll();
  assert.equal(plain(env.context.updateInvite(parent, 'r-s1', id, { credit_to: 'r-pa' })).ok, true);
  assert.equal(env.context.Db.readTable('Matches')[1].credited_to_id, 'r-s1', 'a parent never writes Matches');
});

test('updateInvite credit_to: a move checks the roster again under the lock (Owner, Dec 20 2026)', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const admin = env.signIn('admin@example.com');
  env.context.logInvite(parent, 'r-s1', ENTRY);
  const id = env.context.Db.readTable('Invites')[0].id;
  env.context.Db.update('Invites', 'id', id, { status_id: 'st-registered' });
  env.context.Db.forgetAll();
  // A roster change that lands while the move waits for the lock (after the session was read).
  const later = (patch) => {
    const lock = env.context.Db.withLock;
    env.context.Db.withLock = (fn) => { env.context.Db.withLock = lock; patch(); env.context.Db.forgetAll(); return lock(fn); };
  };
  later(() => env.context.Db.update('Roster', 'id', 'r-s3', { active: 'FALSE' })); // the person picked left
  assert.match(env.context.updateInvite(admin, 'r-s1', id, { credit_to: 'r-s3' }).message, /Pick someone/);
  later(() => env.context.Db.update('Roster', 'id', 'r-admin', { role: 'parent', family_id: 'fam-z' })); // no longer an admin
  assert.match(env.context.updateInvite(admin, 'r-s1', id, { credit_to: 'r-pa' }).message, /Pick someone|only the club/);
  assert.equal(env.context.Db.readTable('Invites')[0].credited_to_id, 'r-s1');
});

test('hubData/logInvite: an admin recruiting as a parent sees that family and credits the parent', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  env.context.logInvite(env.signIn('parent@example.com'), 'r-s1', ENTRY);
  const r = plain(env.context.logInvite(admin, 'r-pa', { ...ENTRY, email: 'other@example.com', first_name: 'Other' }));
  assert.equal(r.ok, true);
  env.context.Db.forgetAll();
  const h = plain(env.context.hubData(admin, 'r-pa'));
  assert.equal(h.actor.id, 'r-pa');
  assert.equal(h.hub.counts.asks, 1, 'the invite is credited to the parent');
  assert.deepEqual(h.family, [{ id: 'r-s1', first_name: 'Sam', last_initial: 'E', last_name: '', asks: 1, said_yes: 0, judges: 0, slots: 0, no_slots: [] }]);
  // The admin as themselves, or as a student, gets no family section.
  assert.equal(plain(env.context.hubData(admin, 'r-admin')).family, undefined);
  assert.equal(plain(env.context.hubData(admin, 'r-s3')).family, undefined);
});

test('hubData: family cards trim padded roster ids and never list a parent as their own student', () => {
  const env = setupEnv();
  env.context.Db.append('Roster', { id: ' r-s5 ', email: '', first_name: 'Sky', last_initial: 'E', role: 'student', family_id: ' fam-a ', is_student: 'TRUE', active: 'TRUE' });
  env.context.Db.append('Roster', { id: 'r-pa2', email: 'parent2@example.com', first_name: 'Lee', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' });
  env.context.Db.forgetAll();
  const fam = plain(env.context.hubData(env.signIn('admin@example.com'), 'r-pa')).family;
  assert.deepEqual(fam.map((f) => f.id), ['r-s1', 'r-s5']);
});

// Instant saves (Dec 20 2026): the page may send a save again after a dropped connection; a one-time request id
// makes the repeat answer as the first save did, without writing a second ask or follow-up.
test('logInvite: a repeated request id saves one ask and answers as the first save', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const id = 'a1b2c3d4-0000-4000-8000-000000000001';
  const first = plain(env.context.logInvite(parent, 'r-s1', ENTRY, false, id));
  assert.equal(first.ok, true);
  const again = plain(env.context.logInvite(parent, 'r-s1', ENTRY, false, id));
  assert.equal(again.ok, true, 'not a duplicate warning');
  assert.equal(again.saved, first.saved);
  assert.equal(again.hub.counts.asks, 1);
  assert.equal(env.spreadsheet.getSheetByName('Invites').getLastRow(), 2, 'one ask row');
  assert.equal(env.spreadsheet.getSheetByName('Contacts').getLastRow(), 2, 'one contact row');
  // A new id for the same person is a new save, so the duplicate warning applies as before.
  assert.ok(env.context.logInvite(parent, 'r-s1', ENTRY, false, 'a1b2c3d4-0000-4000-8000-000000000002').duplicate);
  // Without an id, saves work as before.
  assert.ok(env.context.logInvite(parent, 'r-s1', ENTRY).duplicate);
});

test('logInvite and updateInvite: a bad request id is refused, and another person\u2019s id is theirs only', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  ['short', 'x'.repeat(65), 'has space 123', { id: 'abcdefgh' }, 12345678].forEach((bad) => {
    assert.equal(env.context.logInvite(parent, 'r-s1', ENTRY, false, bad).ok, false);
    assert.equal(env.context.updateInvite(parent, 'r-s1', 'inv-x', { notes: 'x' }, bad).ok, false);
  });
  assert.equal(env.spreadsheet.getSheetByName('Invites').getLastRow(), 1, 'nothing was saved');
  const id = 'shared-id-0001';
  assert.equal(env.context.logInvite(parent, 'r-s1', ENTRY, false, id).ok, true);
  const robin = env.signIn('robin@example.com');
  const theirs = plain(env.context.logInvite(robin, 'r-s3', { ...ENTRY, first_name: 'Grace', last_name: 'Hopper', email: '', phone: '' }, false, id));
  assert.equal(theirs.ok, true);
  assert.equal(theirs.hub.counts.asks, 1, 'Robin\u2019s own ask was saved, not Sam\u2019s answer');
  assert.equal(env.spreadsheet.getSheetByName('Invites').getLastRow(), 3);
});

test('updateInvite: a repeated request id adds one follow-up', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const saved = env.context.logInvite(parent, 'r-s1', ENTRY).saved;
  const change = { follow_up: { method_id: 'cm-phone-call', contact_date: '2026-11-30', outcome: 'Left a message' } };
  const id = 'f0110w-up-0001';
  assert.equal(env.context.updateInvite(parent, 'r-s1', saved, change, id).ok, true);
  const again = plain(env.context.updateInvite(parent, 'r-s1', saved, change, id));
  assert.equal(again.ok, true);
  assert.equal(env.spreadsheet.getSheetByName('Contacts').getLastRow(), 3, 'the first contact and one follow-up');
  assert.equal(again.hub.people.filter((p) => p.id === saved)[0].history.length, 2);
  assert.equal(env.context.updateInvite(parent, 'r-s1', saved, change, 'f0110w-up-0002').ok, true, 'a new id is a new follow-up');
  assert.equal(env.spreadsheet.getSheetByName('Contacts').getLastRow(), 4);
});

// Review of PR 100: a repeat that was waiting on the lock must find the first save's id as soon as it gets the lock.
test('logInvite: the request id is kept before the lock is let go, and dropped if the save fails', () => {
  const env = setupEnv();
  const parent = env.signIn('parent@example.com');
  const Db = env.context.Db, plainLock = Db.withLock;
  const kept = () => [...env.cache.keys()].some((k) => k.startsWith('req:v1:'));
  let heldWhenDone = null;
  Db.withLock = (fn) => plainLock(() => { const out = fn(); heldWhenDone = kept(); return out; });
  assert.equal(env.context.logInvite(parent, 'r-s1', ENTRY, false, 'lock-order-0001').ok, true);
  assert.equal(heldWhenDone, true, 'kept while the lock was still held');
  Db.withLock = plainLock;
  // Saved to the sheet before the id is kept: a flush that fails never leaves the id behind for a waiting repeat.
  const flush0 = env.context.SpreadsheetApp.flush;
  let keptAtFirstFlush = null;
  env.context.SpreadsheetApp.flush = () => { if (keptAtFirstFlush === null) keptAtFirstFlush = kept(); };
  env.cache.clear();
  assert.equal(env.context.logInvite(parent, 'r-s1', { ...ENTRY, first_name: 'Cy', last_name: 'Order', email: '', phone: '' }, false, 'lock-order-0003').ok, true);
  env.context.SpreadsheetApp.flush = flush0;
  assert.equal(keptAtFirstFlush, false, 'the sheet was saved before the id was kept');
  env.cache.clear();
  const flush = env.context.SpreadsheetApp.flush;
  env.context.SpreadsheetApp.flush = () => { throw new Error('Service error'); };
  const r = env.context.logInvite(parent, 'r-s1', { ...ENTRY, first_name: 'Ada', last_name: 'Byron', email: '', phone: '' }, false, 'lock-order-0002');
  env.context.SpreadsheetApp.flush = flush;
  assert.equal(r && r.ok, false);
  assert.equal(kept(), false, 'a save that failed is not remembered as done');
});
