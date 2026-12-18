'use strict';
// Tests for admin settings and lists (src/shared/settings.js, src/server/admin-settings.js). Every person here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Settings = require('../src/shared/settings.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const CUR = { tournament_start: '2027-01-28', tournament_end: '2027-01-30', recruiting_start: '2026-11-01' };
const msg = (r) => (r.ok ? 'ok' : r.message);

test('checkSetting: uses the same rules the app reads settings with', () => {
  assert.equal(Settings.checkSetting('slot_need', ' 400 ', CUR).value, '400');
  assert.match(msg(Settings.checkSetting('slot_need', '12.5', CUR)), /valid number/);
  assert.match(msg(Settings.checkSetting('ask_multiplier', '0', CUR)), /valid number/);
  assert.equal(Settings.checkSetting('avg_slots_per_judge', '', CUR).ok, true); // optional: blank means "calculated"
  assert.match(msg(Settings.checkSetting('slot_target', '', CUR)), /can’t be blank/);
  assert.match(msg(Settings.checkSetting('venue', '  ', CUR)), /can’t be blank/);
  assert.match(msg(Settings.checkSetting('judge_signup_url', 'http://example.com', CUR)), /https/);
  assert.match(msg(Settings.checkSetting('contact_email', 'judges.example.com', CUR)), /email/);
  assert.match(msg(Settings.checkSetting('tournament_start', '2027-02-30', CUR)), /real date/);
  assert.match(msg(Settings.checkSetting('tournament_end', '2027-01-27', CUR)), /end before/);
  assert.match(msg(Settings.checkSetting('recruiting_start', '2027-01-28', CUR)), /start before/);
  assert.match(msg(Settings.checkSetting('tournament_name', 'A <b>B</b>', CUR)), /< and >/);
  assert.match(msg(Settings.checkSetting('venue', 'x'.repeat(201), CUR)), /under 200/);
  assert.match(msg(Settings.checkSetting('slot_need', ['400'], CUR)), /enter a value/);
  // Timezone and sign-in length stay sheet-only (Owner's choice).
  assert.match(msg(Settings.checkSetting('timezone', 'America/Denver', CUR)), /can’t be changed here/);
  assert.match(msg(Settings.checkSetting('session_days', '7', CUR)), /can’t be changed here/);
  assert.equal(Settings.checkSetting('slot_need', '400', { tournament_end: '2027-01-01', tournament_start: '2027-01-28' }).ok, true); // dates only checked when a date changes
});

const MS = { recruiting_start: '2026-11-01', tournament_start: '2027-01-28', rows: [] };
test('checkMilestone: a real date, a whole percent stored as a fraction, and a short label', () => {
  assert.deepEqual(Settings.checkMilestone({ date: '2026-12-25', pct: '30', label: ' 30% by Christmas ' }, MS).value,
    { date: '2026-12-25', pct: '0.3', label: '30% by Christmas', active: 'TRUE' });
  assert.equal(Settings.checkMilestone({ date: '2026-12-25', pct: 30, label: 'x', active: false }, MS).value.active, 'FALSE');
  ['0', '101', '2.5', 'abc'].forEach((pct) => assert.match(msg(Settings.checkMilestone({ date: '2026-12-25', pct, label: 'x' }, MS)), /whole percent/));
  assert.match(msg(Settings.checkMilestone({ date: '2026-11-31', pct: '30', label: 'x' }, MS)), /real date/);
  assert.match(msg(Settings.checkMilestone({ date: '2026-12-25', pct: '30', label: '' }, MS)), /short label/);
});

// PR #22 review fixes.
test('checkMilestone: one in use must be drawable on the public chart; any can be retired', () => {
  const rows = [{ id: 'ms-30', date: '2026-12-25', pct: '0.3', label: 'a', active: 'TRUE' }, { id: 'ms-90', date: '2027-01-25', pct: '0.9', label: 'b', active: 'TRUE' },
    { id: 'ms-old', date: '2026-12-01', pct: '0.5', label: 'c', active: 'FALSE' }];
  const ctx = { ...MS, rows };
  assert.match(msg(Settings.checkMilestone({ date: '2026-11-01', pct: '10', label: 'x' }, ctx)), /after recruiting starts/);
  assert.match(msg(Settings.checkMilestone({ date: '2027-01-28', pct: '95', label: 'x' }, ctx)), /before the tournament/);
  assert.match(msg(Settings.checkMilestone({ date: '2026-12-25', pct: '40', label: 'x' }, ctx)), /already on that date/);
  assert.match(msg(Settings.checkMilestone({ date: '2027-01-10', pct: '95', label: 'x' }, ctx)), /rise over time/); // would knock out the 90%
  assert.match(msg(Settings.checkMilestone({ date: '2027-01-10', pct: '30', label: 'x' }, ctx)), /rise over time/);
  assert.equal(Settings.checkMilestone({ date: '2027-01-10', pct: '60', label: 'x' }, ctx).ok, true);
  assert.equal(Settings.checkMilestone({ date: '2026-12-02', pct: '20', label: 'x' }, ctx).ok, true); // the retired 50% doesn't count
  assert.equal(Settings.checkMilestone({ id: 'ms-90', date: '2027-01-25', pct: '90', label: 'b', active: false }, { ...ctx, tournament_start: '2027-01-01' }).ok, true);
  assert.equal(Settings.checkMilestone({ id: 'ms-90', date: '2027-01-25', pct: '95', label: 'b' }, ctx).ok, true); // its own old value doesn't block it
  assert.equal(Settings.checkMilestone({ id: 'ms-old', date: '2026-12-01', pct: '50', label: 'c' }, ctx).value.active, 'FALSE'); // left out: stays retired
});

test('checkItem: a field left out keeps its stored value, and "in use" matches the invite form', () => {
  const jt = [{ id: 'jt-community', label: 'Community', counts_toward_goal: 'TRUE', sort: '1', active: 'TRUE' },
    { id: 'jt-current-parent', label: 'Current parent', counts_toward_goal: 'FALSE', sort: '2', active: 'FALSE' }];
  const renamed = Settings.checkItem('JudgeTypes', { id: 'jt-current-parent', label: 'Parent' }, jt).value;
  assert.deepEqual([renamed.counts_toward_goal, renamed.active], ['FALSE', 'FALSE']); // old invites still don't count; still retired
  assert.equal(Settings.checkItem('JudgeTypes', { id: 'jt-current-parent', label: 'Parent', active: true, counts_toward_goal: true }, jt).value.counts_toward_goal, 'TRUE');
  // ' TRUE ' with spaces isn't "in use" on the invite form (Access.isActive), so it can't stand in for the last real item.
  const rel = [{ id: 'rel-a', label: 'A', sort: '1', active: 'TRUE' }, { id: 'rel-b', label: 'B', sort: '2', active: ' TRUE ' }];
  assert.match(msg(Settings.checkItem('Relationships', { id: 'rel-a', label: 'A', active: false }, rel)), /at least one item/);
});

const STATUSES = [
  { id: 'st-asked', label: 'Asked', stage: 'asked', sort: '1', active: 'TRUE' },
  { id: 'st-yes', label: 'Said yes', stage: 'said_yes', sort: '2', active: 'TRUE' },
  { id: 'st-sure', label: 'Sure', stage: 'said_yes', sort: '3', active: 'TRUE' },
];

test('checkItem: new ids are unique and stable, names are unique, and lists never run out', () => {
  const rel = [{ id: 'rel-church', label: 'Church', sort: '1', active: 'TRUE' }, { id: 'rel-co-op', label: 'Old', sort: '4', active: 'FALSE' }];
  const added = Settings.checkItem('Relationships', { label: 'Co-op!' }, rel);
  assert.deepEqual([added.isNew, added.id, added.value.sort, added.value.active], [true, 'rel-co-op-2', '5', 'TRUE']);
  assert.match(msg(Settings.checkItem('Relationships', { label: ' church ' }, rel)), /already on the list/);
  assert.equal(Settings.checkItem('Relationships', { id: 'rel-church', label: 'Church family' }, rel).value.label, 'Church family');
  assert.match(msg(Settings.checkItem('Relationships', { id: 'rel-church', label: 'Church', active: false }, rel)), /at least one item/);
  assert.equal(Settings.checkItem('Relationships', { id: 'rel-co-op', label: 'Old', active: false }, rel).ok, true); // already retired
  assert.match(msg(Settings.checkItem('Relationships', { id: 'rel-nope', label: 'X' }, rel)), /wasn’t found/);
  assert.match(msg(Settings.checkItem('Roster', { label: 'X' }, rel)), /can’t be changed here/);
  assert.match(msg(Settings.checkItem('Relationships', { label: '<i>' }, rel)), /short name/);
  const jt = Settings.checkItem('JudgeTypes', { label: 'Coach', counts_toward_goal: false }, []);
  assert.equal(jt.value.counts_toward_goal, 'FALSE');
});

test('checkItem: statuses keep their funnel stage, and every stage keeps one in use', () => {
  assert.match(msg(Settings.checkItem('Statuses', { label: 'Maybe' }, STATUSES)), /funnel/);
  assert.match(msg(Settings.checkItem('Statuses', { label: 'Maybe', stage: 'maybe' }, STATUSES)), /funnel/);
  assert.equal(Settings.checkItem('Statuses', { label: 'Thinking', stage: 'interested' }, STATUSES).value.stage, 'interested');
  const renamed = Settings.checkItem('Statuses', { id: 'st-yes', label: 'Yes!', stage: 'declined' }, STATUSES);
  assert.equal(renamed.value.stage, undefined); // an existing status's stage never changes
  assert.match(msg(Settings.checkItem('Statuses', { id: 'st-asked', label: 'Asked', active: false }, STATUSES)), /funnel stage/);
  assert.equal(Settings.checkItem('Statuses', { id: 'st-sure', label: 'Sure', active: false }, STATUSES).ok, true); // Said yes is still covered
});

test('moveItem: renumbers the whole list, and refuses moves off either end', () => {
  assert.deepEqual(Settings.moveItem(STATUSES, 'st-sure', 'up').map((o) => o.id + ':' + o.sort), ['st-asked:1', 'st-sure:2', 'st-yes:3']);
  assert.deepEqual(Settings.moveItem(STATUSES, 'st-asked', 'up'), []);
  assert.deepEqual(Settings.moveItem(STATUSES, 'st-sure', 'down'), []);
  assert.deepEqual(Settings.moveItem(STATUSES, 'st-nope', 'down'), []);
});

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  [
    { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
    { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
    { id: 'r-s1', email: '', first_name: 'Sam', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  ].forEach((r) => env.context.Db.append('Roster', r));
  env.context.Db.append('Families', { id: 'fam-a', name: 'Evans', active: 'TRUE' });
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}

test('settingsData: admins only, the 13 editable settings, milestones as percents, and retired items included', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.settingsData('bad')), { ok: false, signedIn: false });
  assert.match(env.context.settingsData(env.signIn('parent@example.com')).message, /Only an admin/);
  assert.match(env.context.settingsSave(env.signIn('parent@example.com'), { kind: 'setting', key: 'slot_need', value: '1' }).message, /Only an admin/);
  env.context.Db.update('Relationships', 'id', 'rel-work', { active: 'FALSE' });
  const d = plain(env.context.settingsData(env.signIn('admin@example.com')));
  assert.deepEqual(d.settings.map((s) => s.key), Settings.KEYS);
  assert.equal(d.settings.find((s) => s.key === 'slot_need').value, '356');
  assert.equal(d.settings.find((s) => s.key === 'avg_slots_per_judge').value, '');
  assert.deepEqual(d.milestones.map((m) => [m.date, m.pct]), [['2026-12-25', 30], ['2027-01-25', 90]]);
  assert.equal(d.lists.Relationships.find((r) => r.id === 'rel-work').active, false);
  assert.equal(d.lists.JudgeTypes.find((r) => r.id === 'jt-current-parent').counts_toward_goal, false);
  assert.deepEqual(d.stages, Settings.STAGES);
});

test('settingsData: the hub\u2019s numbers for settings left blank, following any override that is set', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  const hub = plain(env.context.InvitesApi.studentGoals(env.context.Db.config().values, env.context.Db.readTable('Roster')));
  const c = plain(env.context.settingsData(t)).calculated;
  assert.deepEqual(c, { avg_slots_per_judge: hub.avgSlotsPerJudge, judges_per_student_override: hub.judgesPerStudent, asks_per_student_override: hub.asksPerStudent });
  assert.ok(c.avg_slots_per_judge > 0 && c.judges_per_student_override > 0 && c.asks_per_student_override > 0);
  // Asks per student follows a Judges per student override (ask_multiplier 1.25), and the reply to a save carries the new numbers.
  const r = plain(env.context.settingsSave(t, { kind: 'setting', key: 'judges_per_student_override', value: '7' }));
  assert.equal(r.calculated.judges_per_student_override, 7);
  assert.equal(r.calculated.asks_per_student_override, 9);
  // If the goal math can't run, the rest of Settings still loads and the screen just says "Calculated".
  env.context.InvitesApi.studentGoals = () => { throw new RangeError('slotTarget must be positive'); };
  const d = plain(env.context.settingsData(t));
  assert.equal(d.ok, true);
  assert.deepEqual(d.calculated, {});
});

test('settingsSave: a setting is saved, logged, and shows at once (caches cleared)', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  env.context.publicStats();
  env.context.clubBoard(t);
  assert.equal(env.context.Db.config().values.slot_need, 356); // now cached
  assert.ok(env.cache.has('public-stats:v1') && env.cache.has('club-board:v1'));
  const r = plain(env.context.settingsSave(t, { kind: 'setting', key: 'slot_need', value: '400' }));
  assert.equal(r.ok, true);
  assert.equal(r.settings.find((s) => s.key === 'slot_need').value, '400');
  assert.equal(env.context.Db.config().values.slot_need, 400);
  assert.ok(!env.cache.has('public-stats:v1') && !env.cache.has('club-board:v1'));
  assert.equal(env.context.publicStats().need, 400);
  const log = env.context.Db.readTable('AuditLog').filter((a) => a.action === 'settings_save');
  assert.deepEqual(log.map((a) => [a.actor_id, a.table, a.row_id, a.summary]), [['r-admin', 'Config', 'slot_need', 'Changed slot_need']]);
  assert.match(env.context.settingsSave(t, { kind: 'setting', key: 'tournament_end', value: '2027-01-01' }).message, /end before/);
  assert.match(env.context.settingsSave(t, { kind: 'setting', key: 'timezone', value: 'UTC' }).message, /can’t be changed here/);
  assert.equal(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'settings_save').length, 1); // refusals write nothing
});

test('settingsSave: list items are added, retired from the invite form, restored, and moved', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  const rels = () => plain(env.context.hubData(t, 'r-s1')).lookups.relationships.map((r) => r.id);
  const add = plain(env.context.settingsSave(t, { kind: 'item', list: 'Relationships', label: 'Co-op' }));
  assert.equal(add.saved, 'rel-co-op');
  assert.equal(rels()[rels().length - 1], 'rel-co-op'); // offered on the invite form, last
  env.context.settingsSave(t, { kind: 'item', list: 'Relationships', id: 'rel-co-op', label: 'Co-op', active: false });
  assert.ok(!rels().includes('rel-co-op'));
  env.context.settingsSave(t, { kind: 'item', list: 'Relationships', id: 'rel-co-op', label: 'Homeschool co-op', active: true });
  assert.ok(rels().includes('rel-co-op'));
  const moved = plain(env.context.settingsSave(t, { kind: 'move', list: 'Relationships', id: 'rel-co-op', dir: 'up' }));
  assert.deepEqual(moved.lists.Relationships.slice(-2).map((r) => r.id), ['rel-co-op', 'rel-other']);
  assert.deepEqual(rels().slice(-2), ['rel-co-op', 'rel-other']);
  assert.match(env.context.settingsSave(t, { kind: 'move', list: 'Relationships', id: 'rel-family', dir: 'up' }).message, /can’t move/);
  assert.match(env.context.settingsSave(t, { kind: 'item', list: 'Roster', label: 'X' }).message, /can’t be changed here/);
  assert.match(env.context.settingsSave(t, { kind: 'nope', list: 'Relationships' }).message, /went wrong/);
});

test('settingsSave: milestones are added, changed, and retired; the public page follows', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  const add = plain(env.context.settingsSave(t, { kind: 'milestone', date: '2027-01-10', pct: '60', label: '60% by Jan 10' }));
  assert.ok(add.saved.startsWith('ms-'));
  assert.ok(env.context.publicStats().milestones.some((m) => m.label === '60% by Jan 10'));
  env.context.settingsSave(t, { kind: 'milestone', id: add.saved, date: '2027-01-10', pct: '60', label: '60% by Jan 10', active: false });
  assert.ok(!env.context.publicStats().milestones.some((m) => m.label === '60% by Jan 10'));
  assert.match(env.context.settingsSave(t, { kind: 'milestone', id: 'ms-nope', date: '2027-01-10', pct: '60', label: 'x' }).message, /wasn’t found/);
});

test('settingsSave: a duplicate settings row in the sheet still takes the change, and settings are read fresh', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  env.context.Db.append('Config', { key: 'slot_need', value: '300', note: 'pasted twice' });
  assert.equal(plain(env.context.settingsData(t)).settings.find((s) => s.key === 'slot_need').value, '300'); // the last copy wins
  env.context.settingsSave(t, { kind: 'setting', key: 'slot_need', value: '410' });
  assert.equal(env.context.Db.config().values.slot_need, 410);
  env.context.Db.config(); // cached again
  env.context.Db.update('Config', 'key', 'venue', { value: 'Fixed in the sheet' }, { all: true });
  assert.equal(plain(env.context.settingsData(t)).settings.find((s) => s.key === 'venue').value, 'Fixed in the sheet');
  // A milestone the chart couldn't draw is refused on the server too.
  assert.match(env.context.settingsSave(t, { kind: 'milestone', date: '2027-01-10', pct: '95', label: 'x' }).message, /rise over time/);
});

// Carried over from the PR #22 review into 2C-2.
test('checkMilestone: rows the public chart skips (mistyped or from an earlier season) never block a new one', () => {
  const rows = [{ id: 'ms-typo', date: '12/25/2026', pct: '0.9', label: 'a', active: 'TRUE' },
    { id: 'ms-last-year', date: '2026-01-20', pct: '0.95', label: 'b', active: 'TRUE' },
    { id: 'ms-pct-typo', date: '2026-12-10', pct: '30', label: 'c', active: 'TRUE' }, // 30 instead of 0.3 (PR #23 review)
    { id: 'ms-pct-zero', date: '2027-01-20', pct: '0', label: 'd', active: 'TRUE' }];
  assert.equal(Settings.checkMilestone({ date: '2026-12-25', pct: '30', label: 'x' }, { ...MS, rows }).ok, true);
});

test('hubData and orgData: retired items leave the forms but keep their names for old invites and organizations', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  env.context.settingsSave(t, { kind: 'item', list: 'Relationships', id: 'rel-church', label: 'Church', active: false });
  env.context.settingsSave(t, { kind: 'item', list: 'ContactMethods', id: 'cm-email', label: 'Email', active: false });
  const h = plain(env.context.hubData(t, 'r-s1'));
  assert.ok(!h.lookups.relationships.some((r) => r.id === 'rel-church'));
  assert.equal(h.retired_labels['rel-church'], 'Church');
  assert.equal(h.retired_labels['rel-family'], undefined); // only retired ones
  const o = plain(env.context.orgData(t));
  assert.ok(!o.methods.some((m) => m.id === 'cm-email'));
  assert.equal(o.retired_labels['cm-email'], 'Email');
});

test('settingsSave: an admin demoted or signed out before the save runs is refused under the lock', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  const realLock = env.context.Db.withLock;
  // Demote the admin just as the save takes the lock, as if another admin's change landed first.
  env.context.Db.withLock = (fn) => { env.context.Db.withLock = realLock; env.context.Db.update('Roster', 'id', 'r-admin', { role: 'parent' }); return realLock(fn); };
  assert.match(env.context.settingsSave(t, { kind: 'setting', key: 'slot_need', value: '1' }).message, /Only an admin/);
  assert.equal(env.context.Db.config().values.slot_need, 356);
});

test('checkSetting: the club names and the recruitment lead (portable to other clubs)', () => {
  assert.equal(Settings.checkSetting('club_short_name', ' LPSD ', CUR).value, 'LPSD');
  assert.match(msg(Settings.checkSetting('club_short_name', '', CUR)), /can’t be blank/);
  assert.match(msg(Settings.checkSetting('club_short_name', 'x'.repeat(21), CUR)), /20 characters or fewer/);
  assert.equal(Settings.checkSetting('club_full_name', 'Lake Park Speech & Debate', CUR).ok, true);
  assert.match(msg(Settings.checkSetting('lead_name', 'x'.repeat(61), CUR)), /60 characters or fewer/);
  assert.match(msg(Settings.checkSetting('lead_name', 'Pat <i>', CUR)), /< and >/);
  assert.equal(Settings.checkSetting('lead_phone', '(218) 555-0100', CUR).value, '(218) 555-0100');
  assert.equal(Settings.checkSetting('lead_phone', '+1 218.555.0100', CUR).ok, true);
  assert.equal(Settings.checkSetting('lead_phone', '', CUR).ok, true); // blank hides the phone line
  assert.match(msg(Settings.checkSetting('lead_phone', 'call me', CUR)), /phone number/);
  assert.match(msg(Settings.checkSetting('lead_phone', '555-01', CUR)), /phone number/);
});

test('checkSetting: names stay on one line; the tournament page link must be https', () => {
  for (const key of ['club_short_name', 'club_full_name', 'lead_name']) {
    assert.match(msg(Settings.checkSetting(key, 'LPSD\r\nBcc: x@example.com', CUR)), /one line/, key);
    assert.match(msg(Settings.checkSetting(key, 'Tab\there', CUR)), /one line/, key);
  }
  assert.equal(Settings.checkSetting('tournament_url', 'https://example.org/fargo', CUR).value, 'https://example.org/fargo');
  assert.match(msg(Settings.checkSetting('tournament_url', 'http://example.org/fargo', CUR)), /https/);
  assert.match(msg(Settings.checkSetting('tournament_url', 'javascript:alert(1)', CUR)), /https/);
  assert.match(msg(Settings.checkSetting('tournament_url', '', CUR)), /can’t be blank/);
});
