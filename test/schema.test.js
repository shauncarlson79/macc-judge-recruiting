'use strict';
// Tests for the tracker schema, setup(), and the data helpers, against an in-memory fake. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Schema = require('../src/shared/schema.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

// Server code runs in its own vm context (like Apps Script), so compare plain copies of what it returns.
const plain = (x) => JSON.parse(JSON.stringify(x));

test('schema: every table is documented in docs/data-model.md with the same columns', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'data-model.md'), 'utf8');
  for (const name of Schema.ORDER) {
    const row = doc.split('\n').find((l) => l.startsWith(`| \`${name}\` |`));
    assert.ok(row, `docs/data-model.md has no row for ${name}`);
    const documented = row.split('|')[2].match(/`([a-z_]+)`/g).map((s) => s.replace(/`/g, ''));
    assert.deepEqual(documented, Schema.headersFor(name), `columns for ${name} differ from the docs`);
  }
});

test('schema: starter values fit their tables and contain no personal data', () => {
  for (const [name, rows] of Object.entries(Schema.SEEDS)) {
    const headers = Schema.headersFor(name);
    for (const r of rows) {
      for (const k of Object.keys(r)) assert.ok(headers.includes(k), `${name} seed has unknown column ${k}`);
      assert.ok(!/@(?!example\.org)/.test(JSON.stringify(r)), `${name} seed contains a real email address`); // example.org is reserved for samples
    }
  }
  assert.equal(Schema.SEEDS.JudgeTypes.find((r) => r.id === 'jt-current-parent').counts_toward_goal, 'FALSE');
  assert.deepEqual(Schema.SEEDS.Statuses.map((r) => r.stage), ['asked', 'interested', 'said_yes', 'registered', 'declined']);
});

test('parseConfig: types values and falls back on bad input', () => {
  const { values, problems } = Schema.parseConfig([
    { key: 'slot_need', value: '356' },
    { key: 'slot_target', value: 'three hundred' },
    { key: 'ask_multiplier', value: '1.5' },
    { key: 'avg_slots_per_judge', value: '' },
    { key: 'recruiting_start', value: '11/1/2026' },
    { key: 'unknown_key', value: 'x' },
  ]);
  assert.equal(values.slot_need, 356);
  assert.equal(values.slot_target, 380); // fell back
  assert.equal(values.ask_multiplier, 1.5);
  assert.equal(values.avg_slots_per_judge, null); // blank optional number
  assert.equal(values.recruiting_start, '2026-11-01'); // fell back
  assert.equal(values.unknown_key, undefined);
  assert.deepEqual(problems.sort(), ['recruiting_start', 'slot_target']);
});

test('setup: creates every tab with headers, frozen row, and text format', () => {
  const env = createEnv();
  const summary = plain(env.runSetup());
  assert.equal(summary.tabsChecked, Schema.ORDER.length);
  assert.deepEqual(summary.tabsCreated, Schema.ORDER);
  for (const name of Schema.ORDER) {
    const sh = env.spreadsheet.getSheetByName(name);
    assert.deepEqual(sh.rows[0], Schema.headersFor(name));
    assert.equal(sh.frozen, 1);
    assert.ok(sh.formats.some((f) => f.f === '@' && f.row === 1 && f.numCols >= Schema.headersFor(name).length));
  }
  assert.deepEqual(summary.tabsSeeded.sort(), Object.keys(Schema.SEEDS).sort());
  assert.equal(env.lock.waits, 1);
  assert.equal(env.lock.releases, 1);
});

test('setup: running again changes nothing', () => {
  const env = createEnv();
  env.runSetup();
  const before = JSON.stringify([...env.spreadsheet.sheets].map(([n, s]) => [n, s.rows]));
  const second = plain(env.runSetup());
  assert.deepEqual(second.tabsCreated, []);
  assert.deepEqual(second.columnsAdded, []);
  assert.deepEqual(second.tabsSeeded, []);
  assert.equal(JSON.stringify([...env.spreadsheet.sheets].map(([n, s]) => [n, s.rows])), before);
});

test('setup: adds a missing column at the end without touching data', () => {
  const env = createEnv();
  const sh = env.spreadsheet.insertSheet('Families');
  sh.rows = [['id', 'name'], ['fam-1', 'Example Family']]; // older tab without "active"
  const summary = plain(env.runSetup());
  assert.deepEqual(summary.columnsAdded, ['Families.active']);
  assert.deepEqual(sh.rows[0], ['id', 'name', 'active']);
  assert.deepEqual(sh.rows[1].slice(0, 2), ['fam-1', 'Example Family']);
});

test('setup: starter values only go into empty tabs', () => {
  const env = createEnv();
  const sh = env.spreadsheet.insertSheet('Relationships');
  sh.rows = [['id', 'label', 'sort', 'active'], ['rel-custom', 'Custom', '1', 'TRUE']];
  const summary = plain(env.runSetup());
  assert.ok(!summary.tabsSeeded.includes('Relationships'));
  assert.equal(sh.getLastRow(), 2);
});

test('setup: a missing TRACKER_ID gives a plain-language error and releases the lock', () => {
  const env = createEnv({ trackerId: null });
  assert.throws(() => env.runSetup(), /add the TRACKER_ID script property/);
  assert.equal(env.lock.held, false);
});

test('Db: reads and writes by column name under the lock', () => {
  const env = createEnv();
  env.runSetup();
  const { Db } = env.context;
  const waits = env.lock.waits;
  Db.append('Families', { id: 'fam-1', name: 'Example Family', active: true, extra: 'ignored' });
  Db.append('Families', { id: 'fam-2', name: 'Sample Family' });
  assert.equal(env.lock.waits, waits + 2);
  assert.deepEqual(plain(Db.readTable('Families')), [
    { id: 'fam-1', name: 'Example Family', active: 'TRUE' },
    { id: 'fam-2', name: 'Sample Family', active: '' },
  ]);
  assert.equal(Db.update('Families', 'id', 'fam-2', { name: 'Renamed Family', id: 'hijack' }), true);
  assert.equal(Db.readTable('Families')[1].name, 'Renamed Family');
  assert.equal(Db.readTable('Families')[1].id, 'fam-2'); // the key column can't be changed by update
  assert.equal(Db.update('Families', 'id', 'missing', { name: 'x' }), false);
});

test('Db: reordered columns still read correctly', () => {
  const env = createEnv();
  env.runSetup();
  const sh = env.spreadsheet.getSheetByName('Families');
  sh.rows = [['name', 'active', 'id'], ['Example Family', 'TRUE', 'fam-1']];
  assert.deepEqual(plain(env.context.Db.readTable('Families')), [{ name: 'Example Family', active: 'TRUE', id: 'fam-1' }]);
});

test('Db: text that looks like a formula is stored as text', () => {
  const env = createEnv();
  env.runSetup();
  const sh = env.spreadsheet.getSheetByName('Families');
  env.context.Db.append('Families', { id: 'fam-x', name: '=HYPERLINK("http://example.com")' });
  assert.equal(sh.formulas.length, 0);
  assert.equal(env.context.Db.readTable('Families')[0].name, '=HYPERLINK("http://example.com")');
});

test('Db.config: typed values, cached, and cleared by setup', () => {
  const env = createEnv();
  env.runSetup();
  const { Db } = env.context;
  const first = plain(Db.config());
  assert.equal(first.values.slot_need, 356);
  assert.equal(first.values.slot_target, 380);
  assert.deepEqual(first.problems, []);
  env.spreadsheet.getSheetByName('Config').rows.find((r) => r[0] === 'slot_need')[1] = '400';
  assert.equal(Db.config().values.slot_need, 356); // still cached
  Db.clearConfigCache();
  assert.equal(Db.config().values.slot_need, 400);
});

test('Db: a missing tab tells the Owner to run setup()', () => {
  const env = createEnv();
  assert.throws(() => env.context.Db.readTable('Families'), /Run setup\(\)/);
});

// Review fixes (Gemini review on PR #5)
test('public surface: only the reviewed functions can be called from a browser', () => {
  const env = createEnv();
  const callable = Object.keys(env.context).filter((k) => typeof env.context[k] === 'function' && !k.endsWith('_'));
  // Adding to this list is a security review item: every entry must check the session or return public data only.
  assert.deepEqual(callable.sort(), ['clubBoard', 'dailyRegisteredRefresh', 'doGet', 'health', 'helpPage', 'hubData', 'judgeRemove', 'judgeReview', 'judgeSave', 'judgesAssign', 'judgesData', 'judgesRefresh', 'libraryData', 'librarySave', 'logInvite', 'memberContent', 'memberWarmup',
    'myScriptSave', 'onOpen', 'orgData', 'orgSave', 'publicStats',
    'requestCode', 'rosterData', 'rosterImportAdd', 'rosterImportCheck', 'rosterSave', 'rosterTemplate', 'settingsData', 'settingsSave', 'setup',
    // The club template's sheet menu and setup screen: each checks that the caller is the sheet's owner (test/club-setup.test.js).
    'setupMenuData', 'setupMenuGuide', 'setupMenuHubUrl', 'setupMenuHubUrlSave', 'setupMenuOpen', 'setupMenuOpenHub', 'setupMenuSave', 'setupMenuUpdateTabs', 'signOut', 'updateInvite',
    'verifyCode', 'whoAmI']);
});

test('setup: refuses without the one-time ALLOW_SETUP flag and clears the flag after running', () => {
  const env = createEnv();
  assert.throws(() => env.context.setup(), /add ALLOW_SETUP = yes/);
  assert.equal(env.spreadsheet.sheets.size, 0); // nothing touched
  env.props.set('ALLOW_SETUP', 'yes');
  env.context.setup();
  assert.equal(env.props.has('ALLOW_SETUP'), false);
  assert.throws(() => env.context.setup(), /add ALLOW_SETUP = yes/); // flag is single-use
});

test('setup: a blank header cell is never overwritten', () => {
  const env = createEnv();
  const sh = env.spreadsheet.insertSheet('Families');
  sh.rows = [['id', '', 'name'], ['fam-1', '', 'Example Family']];
  env.runSetup();
  assert.deepEqual(sh.rows[0], ['id', '', 'name', 'active']);
});

test('Db: pending writes are flushed before the lock is released', () => {
  const env = createEnv();
  env.runSetup();
  env.events.length = 0;
  env.context.Db.append('Families', { id: 'fam-1', name: 'Example Family' });
  assert.deepEqual(env.events, ['lock', 'flush', 'release']);
});

test('Db.withLock: nested calls share one lock and release once at the end', () => {
  const env = createEnv();
  env.runSetup();
  const { Db } = env.context;
  env.events.length = 0;
  Db.withLock(() => {
    Db.append('Families', { id: 'fam-1', name: 'Example Family' });
    Db.update('Families', 'id', 'fam-1', { active: true });
    assert.equal(env.lock.held, true);
  });
  assert.deepEqual(env.events, ['lock', 'flush', 'release']);
  assert.equal(env.lock.held, false);
});

test('Db: values that start with symbols read back exactly as written', () => {
  const env = createEnv();
  env.runSetup();
  const { Db } = env.context;
  const names = ['+1 701 555 0100', '- left voicemail', '@localclub', "'quoted", '=HYPERLINK("http://example.com")'];
  names.forEach((name, i) => Db.append('Families', { id: `fam-${i}`, name }));
  assert.deepEqual(plain(Db.readTable('Families')).map((r) => r.name), names);
  assert.equal(env.spreadsheet.getSheetByName('Families').formulas.length, 0);
});

test('Db.readTable: pasted dates and checkboxes read as text the app expects', () => {
  const env = createEnv();
  env.runSetup();
  const sh = env.spreadsheet.getSheetByName('Milestones');
  sh.rows[1][1] = new Date('2026-12-25T06:00:00Z'); // midnight Central time
  sh.rows[1][4] = true;
  const row = plain(env.context.Db.readTable('Milestones'))[0];
  assert.equal(row.date, '2026-12-25');
  assert.equal(row.active, 'TRUE');
});

test('Db.update: a blank id is refused and cells are written as plain text', () => {
  const env = createEnv();
  env.runSetup();
  const { Db } = env.context;
  const sh = env.spreadsheet.getSheetByName('Families');
  sh.rows.push(['', 'blank-key row', '']);
  assert.equal(Db.update('Families', 'id', '', { name: 'oops' }), false);
  assert.equal(Db.update('Families', 'id', null, { name: 'oops' }), false);
  assert.equal(sh.rows[1][1], 'blank-key row');
  Db.append('Families', { id: 'fam-1', name: 'Example Family' });
  sh.formats.length = 0;
  Db.update('Families', 'id', 'fam-1', { name: 'Renamed Family' });
  assert.ok(sh.formats.some((f) => f.f === '@'));
});

test('Db.append: a tab without a header row says to run setup()', () => {
  const env = createEnv();
  env.spreadsheet.insertSheet('Families');
  assert.throws(() => env.context.Db.append('Families', { id: 'x' }), /no header row\. Run setup\(\)/);
});

test('parseConfig: per-setting rules fall back on values that would break the app', () => {
  const { values, problems } = Schema.parseConfig([
    { key: 'slot_need', value: '0' },
    { key: 'slot_target', value: '380.5' },
    { key: 'ask_multiplier', value: '0' },
    { key: 'session_days', value: '0' },
    { key: 'judges_per_student_override', value: '2.5' },
    { key: 'asks_per_student_override', value: '0' },
    { key: 'tournament_start', value: '2027-02-29' },
    { key: 'judge_signup_url', value: 'javascript:alert(1)' },
    { key: 'contact_email', value: 'not an email' },
    { key: 'timezone', value: 'America/Chiacgo' },
  ]);
  assert.equal(values.slot_need, 356);
  assert.equal(values.slot_target, 380);
  assert.equal(values.ask_multiplier, 1.25);
  assert.equal(values.session_days, 30);
  assert.equal(values.judges_per_student_override, null);
  assert.equal(values.asks_per_student_override, 0); // zero is a valid override
  assert.equal(values.tournament_start, '2027-01-28');
  assert.equal(values.judge_signup_url, 'https://ncfca.org/judge/');
  assert.equal(values.contact_email, 'judges@example.org');
  assert.equal(values.timezone, 'America/Chicago');
  assert.deepEqual(problems.sort(), ['ask_multiplier', 'contact_email', 'judge_signup_url', 'judges_per_student_override',
    'session_days', 'slot_need', 'slot_target', 'timezone', 'tournament_start']);
});

test('parseConfig: club names and lead phone (a missing row gets the starter value; a saved blank phone stays blank)', () => {
  const S = require('../src/shared/schema.js');
  const missing = S.parseConfig([]).values;
  assert.equal(missing.club_short_name, 'Our club');
  assert.equal(missing.club_full_name, 'Our speech and debate club');
  assert.equal(missing.lead_name, 'our judge recruitment lead');
  assert.equal(missing.lead_phone, ''); // no phone until a club types one, so the sign-in help hides the line
  const blank = S.parseConfig([{ key: 'lead_phone', value: '' }, { key: 'club_short_name', value: 'LPSD' }]);
  assert.equal(blank.values.lead_phone, '');
  assert.equal(blank.values.club_short_name, 'LPSD');
  assert.deepEqual(blank.problems, []);
  const bad = S.parseConfig([{ key: 'lead_phone', value: 'call me' }, { key: 'club_short_name', value: '<b>' }]);
  assert.equal(bad.values.lead_phone, '');
  assert.equal(bad.values.club_short_name, 'Our club');
  assert.deepEqual(bad.problems.sort(), ['club_short_name', 'lead_phone']);
});

test('starter settings: a new club\u2019s sheet names no club, person, phone, tournament or sign-up page', () => {
  const S = require('../src/shared/schema.js');
  const text = S.SEEDS.Config.map((r) => r.key + '=' + r.value + ' ' + r.note).join('\n');
  assert.doesNotMatch(text, /MACC|Moorhead|Shaun|Carlson|Salem|\d{3}-\d{3}-\d{4}|set-judge-tournament|@ncfca\.org/i);
  const v = S.parseConfig([]).values;
  assert.equal(v.tournament_name, 'Our qualifier');
  assert.equal(v.venue, 'Our tournament venue');
  assert.equal(v.tournament_url, 'https://ncfca.org/tournaments/');
});

test('parseConfig: a name with a line break, or a non-https tournament link, falls back to the starter value', () => {
  const S = require('../src/shared/schema.js');
  const r = S.parseConfig([
    { key: 'club_short_name', value: 'LPSD\r\nBcc: x@example.com' }, { key: 'lead_name', value: 'Pat\nDoe' },
    { key: 'tournament_url', value: 'http://example.org/fargo' },
  ]);
  assert.equal(r.values.club_short_name, 'Our club');
  assert.equal(r.values.lead_name, 'our judge recruitment lead');
  assert.equal(r.values.tournament_url, 'https://ncfca.org/tournaments/');
  assert.deepEqual(r.problems.sort(), ['club_short_name', 'lead_name', 'tournament_url']);
  assert.equal(S.parseConfig([{ key: 'tournament_url', value: 'https://example.org/fargo' }]).values.tournament_url, 'https://example.org/fargo');
});
