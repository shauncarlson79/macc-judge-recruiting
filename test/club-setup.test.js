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
  assert.deepEqual(r, { ok: true, tabs: 22, adminAdded: true, timeZone: 'Eastern', trigger: true });
  assert.equal(env.props.get('MAIL_MODE'), 'live'); // sign-in codes go out (Gemini review on #109)
  assert.ok(env.props.get('CLUB_SETUP_AT'));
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

test('save again: changes settings, keeps one admin row, and moves the one trigger to the new time zone', () => {
  const env = boundEnv();
  env.context.setupMenuSave(input());
  const r = plain(env.context.setupMenuSave(input({ club_short_name: 'Lakes', timezone: 'America/Los_Angeles' })));
  assert.equal(r.adminAdded, false);
  assert.equal(env.context.Db.config().values.club_short_name, 'Lakes');
  assert.equal(env.context.Db.readTable('Roster').length, 1);
  assert.deepEqual(plain(env.triggers).map((t) => t.tz), ['America/Los_Angeles']); // replaced, not kept (Gemini review on #109)
});

test('save again: keeps Recruiting starts and the club target, and allows a first day that has passed', () => {
  const env = boundEnv();
  env.context.setupMenuSave(input());
  const { Db } = env.context;
  Db.update('Config', 'key', 'slot_target', { value: '300' });
  Db.update('Config', 'key', 'recruiting_start', { value: '2026-11-15' });
  Db.clearConfigCache();
  env.context.authNow_ = () => Date.UTC(2027, 1, 19, 15, 0, 0); // during the tournament
  const r = plain(env.context.setupMenuSave(input({ venue: 'Grace Church, 200 Main St, Lakeside' })));
  assert.equal(r.ok, true, JSON.stringify(r));
  const cfg = Db.config().values;
  assert.equal(cfg.slot_target, 300);
  assert.equal(cfg.recruiting_start, '2026-11-15');
  assert.equal(cfg.venue, 'Grace Church, 200 Main St, Lakeside');
  // The kept start date still has to come before the tournament.
  assert.equal(plain(env.context.setupMenuSave(input({ tournament_start: '2026-11-01', tournament_end: '2026-11-02' }))).field, 'tournament_start');
});

test('data on a second run: every saved answer, including ones that match a starter value', () => {
  const env = boundEnv();
  env.context.setupMenuSave(input({ timezone: 'America/Chicago', slot_need: '356' })); // both equal the starter values
  const d = plain(env.context.setupMenuData());
  assert.equal(d.email, OWNER);
  assert.equal(d.saved.club_short_name, 'Lakeside');
  assert.equal(d.saved.timezone, 'America/Chicago');
  assert.equal(d.saved.slot_need, '356');
  assert.equal(d.saved.lead_phone, '');
  assert.equal(d.saved.first_name, 'Alex');
  // A copy of a sheet that was set up (the template, by mistake) starts blank: its TRACKER_ID names the other sheet.
  const copy = boundEnv({ trackerId: 'the-template-sheet' });
  copy.props.set('CLUB_SETUP_AT', '2026-12-01T00:00:00.000Z');
  assert.deepEqual(plain(copy.context.setupMenuData()).saved, {});
});

test('after setup, the first admin can get a sign-in code by email', () => {
  const env = boundEnv();
  env.context.setupMenuSave(input());
  env.context.requestCode(OWNER);
  assert.equal(env.mail.length, 1);
  assert.equal(env.mail[0].to, OWNER);
  // A MAIL_MODE someone already chose (a test copy that logs only) is left alone.
  const quiet = boundEnv();
  quiet.props.set('MAIL_MODE', 'off');
  quiet.context.setupMenuSave(input());
  assert.equal(quiet.props.get('MAIL_MODE'), 'off');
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
  assert.equal(env.ui.dialogs.pop().page.file, 'client/open-hub');
  // Google's own guess at the address (a dead ID, Google bug 235862472) is never used: nothing is saved until the owner pastes it.
  const guess = boundEnv({ url: 'https://script.google.com/macros/s/example-guess-id/exec' });
  assert.deepEqual(plain(guess.context.setupMenuHubUrl()), { ok: true, url: '' });
  // Someone else in the sheet sees only the owner message.
  const other = boundEnv({ user: 'helper@example.com' });
  other.context.setupMenuOpenHub();
  assert.equal(other.ui.dialogs.length, 0);
  assert.match(other.ui.alerts.pop(), /Only the sheet’s owner/);
});

test('hubUrl: accepts only a Web app URL ending in /exec', () => {
  const id = 'AKfycbzEXAMPLE_example-0123456789';
  for (const good of [`https://script.google.com/macros/s/${id}/exec`, `  https://script.google.com/macros/s/${id}/exec  `,
    `https://script.google.com/a/macros/example.org/s/${id}/exec`, `https://script.google.com/a/macros/sub.example.co.uk/s/${id}/exec`]) {
    assert.deepEqual(ClubSetup.hubUrl(good), { ok: true, url: good.trim() }, good);
  }
  // Pasted without https:// in front, as the box's example shows it: added (Gemini review on #112).
  assert.deepEqual(ClubSetup.hubUrl(`script.google.com/macros/s/${id}/exec`), { ok: true, url: `https://script.google.com/macros/s/${id}/exec` });
  // Capitals in the scheme or host are fine; the deployment ID keeps its case (Gemini follow-up on #112).
  for (const typed of [`Script.google.com/macros/s/${id}/exec`, `HTTPS://Script.Google.com/macros/s/${id}/exec`]) {
    assert.deepEqual(ClubSetup.hubUrl(typed), { ok: true, url: `https://script.google.com/macros/s/${id}/exec` }, typed);
  }
  assert.match(ClubSetup.hubUrl(`Script.google.com/macros/s/${id}/dev`).message, /private test address/);
  assert.equal(ClubSetup.hubUrl(42).ok, false);
  assert.match(ClubSetup.hubUrl('').message, /Paste your hub/);
  assert.match(ClubSetup.hubUrl(`https://script.google.com/macros/s/${id}/dev`).message, /private test address/);
  for (const bad of [`http://script.google.com/macros/s/${id}/exec`, `https://example.org/macros/s/${id}/exec`,
    `https://script.google.com.example.org/macros/s/${id}/exec`, `https://script.google.com/macros/s/${id}/exec?x=1`,
    `https://script.google.com/macros/s/${id}/exec"><script>`, `https://script.google.com/macros/s/a b/exec`,
    'https://script.google.com/macros/s/short/exec', `https://docs.google.com/spreadsheets/d/${id}/edit`, 'javascript:alert(1)',
    // Workspace form: only a real domain, never dot segments (Gemini review on #112).
    `https://script.google.com/a/macros/../s/${id}/exec`, `https://script.google.com/a/macros/./s/${id}/exec`,
    `https://script.google.com/a/macros/-example.org/s/${id}/exec`, `https://script.google.com/a/macros/example/s/${id}/exec`]) {
    assert.equal(ClubSetup.hubUrl(bad).ok, false, bad);
    assert.match(ClubSetup.hubUrl(bad).message, /isn’t a hub address/, bad);
  }
});

test('Open the hub: the owner pastes the address once, then it is shown; owner only', () => {
  const url = 'https://script.google.com/macros/s/AKfycbzEXAMPLE_example-0123456789/exec';
  const env = boundEnv();
  assert.deepEqual(plain(env.context.setupMenuHubUrlSave('https://script.google.com/macros/s/AKfycbzEXAMPLE/dev')).ok, false);
  assert.equal(env.props.has('HUB_URL'), false);
  assert.deepEqual(plain(env.context.setupMenuHubUrlSave(` ${url} `)), { ok: true, url });
  assert.deepEqual(plain(env.context.setupMenuHubUrl()), { ok: true, url });
  // Change address: a new one replaces it.
  const url2 = url.replace('0123456789', '9876543210');
  env.context.setupMenuHubUrlSave(url2);
  assert.equal(plain(env.context.setupMenuHubUrl()).url, url2);
  // Not the owner (or a web visitor): refused, and nothing changes.
  const other = boundEnv({ user: 'helper@example.com' });
  other.props.set('HUB_URL', JSON.stringify({ sheet: 'club-copy-1', url }));
  assert.equal(plain(other.context.setupMenuHubUrl()).ok, false);
  assert.equal(plain(other.context.setupMenuHubUrlSave(url2)).ok, false);
  assert.equal(JSON.parse(other.props.get('HUB_URL')).url, url);
  // A copy of a sheet carries the script's properties: an address saved for another sheet isn't this hub's.
  const copy = boundEnv();
  copy.props.set('HUB_URL', JSON.stringify({ sheet: 'template-sheet', url }));
  assert.deepEqual(plain(copy.context.setupMenuHubUrl()), { ok: true, url: '' });
  copy.props.set('HUB_URL', 'not json');
  assert.deepEqual(plain(copy.context.setupMenuHubUrl()), { ok: true, url: '' });
  // Read back trimmed and as text only (Gemini review on #112).
  copy.props.set('HUB_URL', JSON.stringify({ sheet: 'club-copy-1', url: ` ${url} ` }));
  assert.deepEqual(plain(copy.context.setupMenuHubUrl()), { ok: true, url });
  copy.props.set('HUB_URL', JSON.stringify({ sheet: 'club-copy-1', url: [url] }));
  assert.deepEqual(plain(copy.context.setupMenuHubUrl()), { ok: true, url: '' });
});

test('a refused trigger keeps the one already running and says so (Gemini review on #109)', () => {
  const env = boundEnv();
  env.context.setupMenuSave(input());
  assert.equal(env.triggers.length, 1);
  // Google refuses the next trigger (a quota, say).
  env.context.ScriptApp.newTrigger = ((real) => (fn) => { const b = real(fn); b.create = () => { throw new Error('Too many triggers'); }; return b; })(env.context.ScriptApp.newTrigger);
  const r = plain(env.context.setupMenuSave(input({ timezone: 'America/Denver' })));
  assert.equal(r.ok, true);
  assert.equal(r.trigger, false);
  assert.deepEqual(plain(env.triggers).map((t) => t.tz), ['America/New_York']); // old one still there
});

test('a deleted Roster tab doesn\u2019t stop the setup screen from opening, and saving rebuilds it', () => {
  const env = boundEnv();
  env.context.setupMenuSave(input());
  env.spreadsheet.deleteSheet(env.spreadsheet.getSheetByName('Roster'));
  const d = plain(env.context.setupMenuData());
  assert.equal(d.ok, true);
  assert.equal(d.saved.club_short_name, 'Lakeside');
  assert.equal(plain(env.context.setupMenuSave(input())).ok, true);
  assert.ok(env.spreadsheet.getSheetByName('Roster'));
  assert.equal(env.context.Db.readTable('Roster').filter((p) => p.role === 'admin').length, 1);
});

// Starter milestones follow the club's own season on the first setup (Dec 21 2026 to Feb 18 2027 = 59 days here).
const SEED_MS = require('../src/shared/schema.js').SEEDS.Milestones;
const seedRows = () => SEED_MS.map((m) => ({ ...m }));

test('starterMilestones: 40% of the way to the tournament, and a week before it', () => {
  assert.deepEqual(ClubSetup.starterMilestones(seedRows(), SEED_MS, '2026-12-21', '2027-02-18'), [
    { id: 'ms-30', date: '2027-01-13', label: '30% by Jan 13' },
    { id: 'ms-90', date: '2027-02-11', label: '90% by tournament week' },
  ]);
  // A spring tournament, across a month end.
  assert.deepEqual(ClubSetup.starterMilestones(seedRows(), SEED_MS, '2026-12-23', '2027-03-18').map((m) => m.date), ['2027-01-26', '2027-03-11']);
});

test('starterMilestones: a changed, added or retired milestone, or a short season, leaves the tab alone', () => {
  const at = (fn) => { const rows = seedRows(); fn(rows); return ClubSetup.starterMilestones(rows, SEED_MS, '2026-12-21', '2027-02-18'); };
  assert.equal(at((r) => { r[0].date = '2027-01-01'; }), null);
  assert.equal(at((r) => { r[1].label = 'Almost there'; }), null);
  assert.equal(at((r) => { r[0].active = 'FALSE'; }), null);
  assert.equal(at((r) => { r.push({ id: 'ms-50', date: '2027-01-20', pct: '0.5', label: 'Halfway', active: 'TRUE' }); }), null);
  assert.equal(ClubSetup.starterMilestones(seedRows(), SEED_MS, '2026-12-21', '2027-01-03'), null); // 13 days
  assert.equal(ClubSetup.starterMilestones(seedRows(), SEED_MS, '2026-12-21', 'soon'), null);
  assert.equal(ClubSetup.starterMilestones(seedRows(), SEED_MS, '2026-12-21', '2027-02-30'), null); // not a real day (Gemini review on #113)
  assert.ok(ClubSetup.starterMilestones(seedRows(), SEED_MS, '2026-12-21', '2027-01-04')); // 14 days fits both
});

test('save: the first run moves the starter milestones; a second run never does', () => {
  const env = boundEnv();
  env.context.setupMenuSave(input());
  const { Db } = env.context;
  const dates = () => Db.readTable('Milestones').map((m) => [m.id, m.date, m.label]);
  assert.deepEqual(dates(), [['ms-30', '2027-01-13', '30% by Jan 13'], ['ms-90', '2027-02-11', '90% by tournament week']]);
  env.context.setupMenuSave(input({ tournament_start: '2027-03-18', tournament_end: '2027-03-20' }));
  assert.deepEqual(dates(), [['ms-30', '2027-01-13', '30% by Jan 13'], ['ms-90', '2027-02-11', '90% by tournament week']]);
});
