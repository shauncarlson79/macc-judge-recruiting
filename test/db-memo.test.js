'use strict';
// Per-request memo in src/server/db.js (PR #38, Gemini review): reads are reused within one request and always
// dropped by a write, by a lock boundary, and by clearConfigCache().
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/fake-apps-script.js');

function setup() {
  const env = createEnv();
  env.runSetup();
  const Db = env.context.Db;
  Db.forgetAll(); // a fresh request
  return { env, Db, raw: env.spreadsheet.getSheetByName('Families') };
}
const names = (rows) => rows.map((r) => r.name);

test('Db memo: one openById and one tab read per request, reused until something writes', () => {
  const { env, Db, raw } = setup();
  const before = env.opened.length;
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha']);
  raw.write(2, 2, 'Changed by hand'); // straight to the sheet, not through Db
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha'], 'the second read reused the first');
  Db.readTable('Roster');
  assert.equal(env.opened.length - before, 1, 'the spreadsheet was opened once');
  Db.forgetAll(); // next request
  assert.deepEqual(names(Db.readTable('Families')), ['Changed by hand']);
});

test('Db memo: changing a returned row never changes the cached copy', () => {
  const { Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  const first = Db.readTable('Families');
  first[0].name = 'Mutated';
  first.push({ id: 'x' });
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha']);
});

test('Db memo: append and update drop the cached tab, also inside an outer lock', () => {
  const { env, Db } = setup();
  Db.withLock(() => {
    assert.deepEqual(Db.readTable('Families'), []);
    Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
    assert.deepEqual(names(Db.readTable('Families')), ['Alpha'], 'append inside the lock');
    Db.update('Families', 'id', 'f1', { name: 'Beta' });
    assert.deepEqual(names(Db.readTable('Families')), ['Beta'], 'update inside the lock');
  });
  assert.equal(env.lock.held, false);
  Db.readTable('Families');
  Db.update('Families', 'id', 'f1', { name: 'Gamma' });
  assert.deepEqual(names(Db.readTable('Families')), ['Gamma'], 'update outside a lock');
});

test('Db memo: withLock forgets reads on entry and exit, nested or not', () => {
  const { Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.readTable('Families');
  raw.write(2, 2, 'Someone else'); // another person's write while we waited for the lock
  Db.withLock(() => {
    assert.deepEqual(names(Db.readTable('Families')), ['Someone else'], 'fresh read after getting the lock');
    Db.withLock(() => { raw.write(2, 2, 'Nested'); });
    assert.deepEqual(names(Db.readTable('Families')), ['Nested'], 'fresh read after a nested lock');
    raw.write(2, 2, 'Setup-style write');
  });
  assert.deepEqual(names(Db.readTable('Families')), ['Setup-style write'], 'fresh read after the lock');
});

test('Db memo: clearConfigCache drops the cached Config tab', () => {
  const { env, Db } = setup();
  Db.readTable('Config');
  const cfg = env.spreadsheet.getSheetByName('Config');
  const keyCol = cfg.rows[0].indexOf('key') + 1;
  const valCol = cfg.rows[0].indexOf('value') + 1;
  const row = cfg.rows.findIndex((r) => r[keyCol - 1] === 'slot_target') + 1;
  cfg.write(row, valCol, '999');
  assert.notEqual(Db.readTable('Config').find((r) => r.key === 'slot_target').value, '999');
  Db.clearConfigCache();
  assert.equal(Db.readTable('Config').find((r) => r.key === 'slot_target').value, '999');
});
