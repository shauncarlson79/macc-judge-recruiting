'use strict';
// Tests for the club template's first-run setup: the checks (src/shared/club-setup.js) and the sheet's Judge Hub menu
// and setup screen calls (src/server/admin-setup.js), against an in-memory fake. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const ClubSetup = require('../src/shared/club-setup.js');
const { createEnv, FakeSpreadsheet } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const NOW = new Date(Date.UTC(2026, 11, 21, 18, 0, 0)); // Dec 21 2026
const OWNER = 'owner@example.com';

function input(over = {}) {
  return {
    club_short_name: 'Lakeside', club_full_name: 'Lakeside Speech and Debate Club', tournament_name: 'Lakeside Qualifier',
    tournament_start: '2027-02-18', tournament_end: '2027-02-20', venue: 'Grace Church, 100 Main St, Lakeside',
    timezone: 'America/New_York', slot_need: '240', judge_signup_url: 'https://example.org/judge-signup',
    lead_name: 'Alex Rivera', contact_email: 'judges@example.org', lead_phone: '', first_name: 'Alex', last_name: 'Rivera', ...over,
  };
}

// A copy of the template: a sheet with only the Start here tab (or nothing), the script bound to it, no tracker ID.
function boundEnv({ user = OWNER, url = null, trackerId = null } = {}) {
  const env = createEnv({ trackerId, spreadsheet: new FakeSpreadsheet('Copy of Judge Hub', 'club-copy-1'), bound: { owner: OWNER, user, url } });
  env.context.authNow_ = () => NOW.getTime();
  return env;
}

test('check: a full answer becomes the settings, with target = need and recruiting starting today', () => {
  const r = ClubSetup.check(input(), OWNER, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.config.slot_need, '240');
  assert.equal(r.config.slot_target, '240');
  assert.equal(r.config.recruiting_start, '2026-12-21');
  assert.equal(r.config.timezone, 'America/New_York');
  assert.equal(r.config.lead_phone, '');
  assert.deepEqual(r.admin, { email: OWNER, first_name: 'Alex', last_name: 'Rivera', last_initial: 'R' });
});

test('check: each problem names its field and the step to go back to', () => {
  const cases = [
    [{ club_short_name: '' }, 'club_short_name', 1],
    [{ club_short_name: 'A name that is far too long' }, 'club_short_name', 1],
    [{ timezone: 'Europe/London' }, 'timezone', 2],
    [{ tournament_start: '2026-12-01' }, 'tournament_start', 2],
    [{ tournament_end: '2027-02-17' }, 'tournament_end', 2],
    [{ tournament_end: '' }, 'tournament_end', 2],
    [{ slot_need: 'lots' }, 'slot_need', 2],
    [{ judge_signup_url: 'http://example.org' }, 'judge_signup_url', 2],
    [{ contact_email: 'not an email' }, 'contact_email', 3],
    [{ lead_phone: '12' }, 'lead_phone', 3],
    [{ venue: 'Hall <b>' }, 'venue', 2],
    [{ first_name: '' }, 'first_name', 3],
    [{ last_name: '9lives' }, 'last_name', 3],
    [{ club_full_name: ['x'] }, 'club_full_name', 1],
  ];
  for (const [over, field, step] of cases) {
    const r = ClubSetup.check(input(over), OWNER, NOW);
    assert.equal(r.ok, false, JSON.stringify(over));
    assert.equal(r.field, field, JSON.stringify(over));
    assert.equal(r.step, step, JSON.stringify(over));
    assert.ok(r.message);
  }
  assert.equal(ClubSetup.check(input(), '', NOW).ok, false); // no email for the owner: refuse
});

test('menu: onOpen adds the Judge Hub menu and the Start here tab once', () => {
  const env = boundEnv();
  env.context.onOpen();
  assert.deepEqual(env.ui.menus.map((m) => m.name), ['Judge Hub']);
  assert.deepEqual(env.ui.menus[0].items.map((i) => i[1]), ['setupMenuOpen', 'setupMenuOpenHub', 'setupMenuUpdateTabs', 'setupMenuGuide']);
  assert.ok(env.spreadsheet.getSheetByName('Start here'));
  env.context.onOpen();
  assert.equal([...env.spreadsheet.sheets.keys()].filter((n) => n === 'Start here').length, 1);
});

test('menu: nothing happens in a standalone project (no sheet), as in the MACC hub', () => {
  const env = createEnv();
  env.context.onOpen(); // no error
  assert.equal(plain(env.context.setupMenuData()).ok, false);
  assert.equal(plain(env.context.setupMenuSave(input())).ok, false);
  assert.equal(env.spreadsheet.sheets.size, 0);
});

test('owner only: a web-app visitor or another editor is refused and nothing changes', () => {
  for (const user of ['', 'editor@example.com']) {
    const env = boundEnv({ user });
    assert.match(plain(env.context.setupMenuData()).message, /Only the sheet’s owner/);
    assert.match(plain(env.context.setupMenuSave(input())).message, /Only the sheet’s owner/);
    env.context.setupMenuOpen();
    env.context.setupMenuUpdateTabs();
    env.context.setupMenuOpenHub();
    assert.equal(env.ui.dialogs.length, 0);
    assert.equal(env.spreadsheet.sheets.size, 0);
    assert.equal(env.props.has('TRACKER_ID'), false);
    assert.equal(env.triggers.length, 0);
  }
});

test('save: builds the tabs, saves settings, adds the owner as admin, sets the time zone and the trigger', () => {
  const env = boundEnv({ trackerId: 'the-template-sheet' }); // a copy can carry the template's ID: setup points it here
  env.spreadsheet.insertSheet('Sheet1');
  env.spreadsheet.insertSheet('Start here').write(1, 1, 'Start here');
  const r = plain(env.context.setupMenuSave(input()));
  assert.deepEqual(r, { ok: true, tabs: 22, adminAdded: true, timeZone: 'Eastern', trigger: true, online: false });
  assert.equal(env.props.get('TRACKER_ID'), 'club-copy-1');
  assert.equal(env.spreadsheet.timeZone, 'America/New_York');
  assert.equal(env.spreadsheet.getSheetByName('Sheet1'), null); // empty default tab removed
  assert.ok(env.spreadsheet.getSheetByName('Start here'));
  const cfg = env.context.Db.config().values;
  assert.equal(cfg.club_short_name, 'Lakeside');
  assert.equal(cfg.slot_target, 240);
  assert.equal(cfg.timezone, 'America/New_York');
  assert.equal(cfg.tournament_start, '2027-02-18');
  const admins = env.context.Db.readTable('Roster').filter((p) => p.role === 'admin');
  assert.equal(admins.length, 1);
  assert.equal(admins[0].email, OWNER);
  assert.equal(admins[0].last_initial, 'R');
  assert.deepEqual(plain(env.triggers), [{ fn: 'dailyRegisteredRefresh', days: 1, hour: 5, tz: 'America/New_York' }]);
  const audit = env.context.Db.readTable('AuditLog');
  assert.equal(audit[audit.length - 1].action, 'club_setup');
  assert.ok(!/Lakeside|example\.com/.test(JSON.stringify(audit))); // counts only, no names or emails
});

test('save again: changes settings, keeps one admin row and one trigger, and offers saved values back', () => {
  const env = boundEnv({ url: 'https://script.google.com/macros/s/example/exec' });
  env.context.setupMenuSave(input());
  const d = plain(env.context.setupMenuData());
  assert.equal(d.email, OWNER);
  assert.equal(d.saved.club_short_name, 'Lakeside');
  assert.equal(d.saved.timezone, 'America/New_York');
  assert.equal(d.saved.first_name, 'Alex');
  const r = plain(env.context.setupMenuSave(input({ club_short_name: 'Lakes', timezone: 'America/Chicago' })));
  assert.equal(r.adminAdded, false);
  assert.equal(r.online, true);
  assert.equal(env.context.Db.config().values.club_short_name, 'Lakes');
  assert.equal(env.context.Db.readTable('Roster').length, 1);
  assert.equal(env.triggers.length, 1);
});

test('first data call on a fresh copy offers no starter values, only the owner and the time zones', () => {
  const env = boundEnv();
  const d = plain(env.context.setupMenuData());
  assert.equal(d.ok, true);
  assert.deepEqual(d.saved, {});
  assert.deepEqual(d.timeZones.map((z) => z.label), ['Eastern', 'Central', 'Mountain', 'Arizona', 'Pacific', 'Alaska', 'Hawaii']);
});

test('a bad answer is refused before anything is written', () => {
  const env = boundEnv();
  const r = plain(env.context.setupMenuSave(input({ contact_email: 'nope' })));
  assert.equal(r.ok, false);
  assert.equal(r.step, 3);
  assert.equal(env.spreadsheet.sheets.size, 0);
  assert.equal(env.props.has('TRACKER_ID'), false);
});

test('Update tabs and Open the hub: owner only, with plain messages', () => {
  const env = boundEnv();
  env.context.setupMenuUpdateTabs();
  assert.match(env.ui.alerts.pop(), /Set up the hub first/);
  env.context.setupMenuSave(input());
  env.context.setupMenuUpdateTabs();
  assert.match(env.ui.alerts.pop(), /already up to date/);
  env.context.setupMenuOpenHub();
  assert.match(env.ui.alerts.pop(), /isn’t online yet/);
  const online = boundEnv({ url: 'https://script.google.com/macros/s/example/exec' });
  online.context.setupMenuOpenHub();
  assert.match(online.ui.dialogs[0].page.html, /macros\/s\/example\/exec/);
  online.context.setupMenuOpen();
  assert.equal(online.ui.dialogs[1].page.file, 'client/setup');
});
