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
      assert.ok(!/@(?!ncfca\.org)/.test(JSON.stringify(r)), `${name} seed contains an email address`);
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
  const summary = plain(env.context.setup());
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
  env.context.setup();
  const before = JSON.stringify([...env.spreadsheet.sheets].map(([n, s]) => [n, s.rows]));
  const second = plain(env.context.setup());
  assert.deepEqual(second.tabsCreated, []);
  assert.deepEqual(second.columnsAdded, []);
  assert.deepEqual(second.tabsSeeded, []);
  assert.equal(JSON.stringify([...env.spreadsheet.sheets].map(([n, s]) => [n, s.rows])), before);
});

test('setup: adds a missing column at the end without touching data', () => {
  const env = createEnv();
  const sh = env.spreadsheet.insertSheet('Families');
  sh.rows = [['id', 'name'], ['fam-1', 'Example Family']]; // older tab without "active"
  const summary = plain(env.context.setup());
  assert.deepEqual(summary.columnsAdded, ['Families.active']);
  assert.deepEqual(sh.rows[0], ['id', 'name', 'active']);
  assert.deepEqual(sh.rows[1].slice(0, 2), ['fam-1', 'Example Family']);
});

test('setup: starter values only go into empty tabs', () => {
  const env = createEnv();
  const sh = env.spreadsheet.insertSheet('Relationships');
  sh.rows = [['id', 'label', 'sort', 'active'], ['rel-custom', 'Custom', '1', 'TRUE']];
  const summary = plain(env.context.setup());
  assert.ok(!summary.tabsSeeded.includes('Relationships'));
  assert.equal(sh.getLastRow(), 2);
});

test('setup: a missing TRACKER_ID gives a plain-language error and releases the lock', () => {
  const env = createEnv({ trackerId: null });
  assert.throws(() => env.context.setup(), /add the TRACKER_ID script property/);
  assert.equal(env.lock.held, false);
});

test('Db: reads and writes by column name under the lock', () => {
  const env = createEnv();
  env.context.setup();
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
  env.context.setup();
  const sh = env.spreadsheet.getSheetByName('Families');
  sh.rows = [['name', 'active', 'id'], ['Example Family', 'TRUE', 'fam-1']];
  assert.deepEqual(plain(env.context.Db.readTable('Families')), [{ name: 'Example Family', active: 'TRUE', id: 'fam-1' }]);
});

test('Db: text that looks like a formula is stored as text', () => {
  const env = createEnv();
  env.context.setup();
  const sh = env.spreadsheet.getSheetByName('Families');
  env.context.Db.append('Families', { id: 'fam-x', name: '=HYPERLINK("http://example.com")' });
  assert.equal(sh.formulas.length, 0);
  assert.equal(env.context.Db.readTable('Families')[0].name, '=HYPERLINK("http://example.com")');
});

test('Db.config: typed values, cached, and cleared by setup', () => {
  const env = createEnv();
  env.context.setup();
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
