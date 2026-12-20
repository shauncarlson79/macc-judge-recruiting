'use strict';
// Per-request memo in src/server/db.js (PR #38, Gemini review): reads are reused within one request and always
// dropped by a write, when the lock begins, and by clearConfigCache(). Reads made under the lock outlive it (Dec 20 2026).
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
const names = (rows) => Array.from(rows, (r) => r.name); // a plain array here, whichever realm the rows came from

test('Db memo: one openById and one tab read per request, reused until something writes', () => {
  const { env, Db, raw } = setup();
  const before = env.opened.length;
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha']);
  raw.write(2, 2, 'Changed by hand'); // straight to the sheet, not through Db
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha'], 'the second read reused the first');
  Db.readTable('Roster');
  assert.equal(env.opened.length - before, 1, 'the spreadsheet was opened once');
  Db.forgetAll(); // next request: Families is a lookup tab, so its 5-minute cached copy is still used
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha']);
  env.cache.clear(); // the cached copy expired
  Db.forgetAll();
  assert.deepEqual(names(Db.readTable('Families')), ['Changed by hand']);
});

// Lookup tabs (speed audit Q2): kept in the script cache between requests, never trusted under the lock.
test('Db lookup cache: later requests skip the sheet, all lookups come from one cache call', () => {
  const { env, Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.readTable('Families'); Db.readTable('Statuses'); // first request reads the sheet and caches both
  raw.write(2, 2, 'Changed by hand');
  Db.forgetAll();
  const cache = env.context.CacheService.getScriptCache;
  let calls = 0;
  env.context.CacheService.getScriptCache = () => { const c = cache(); const g = c.getAll; c.getAll = (k) => { calls++; return g(k); }; return c; };
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha'], 'from the cache');
  assert.ok(Db.readTable('Statuses').length > 0, 'from the cache too');
  assert.equal(calls, 1, 'one getAll for every lookup tab');
  env.context.CacheService.getScriptCache = cache;
});

test('Db lookup cache: under the lock the sheet is read, and a write drops the cached copy after the flush', () => {
  const { env, Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.readTable('Families');
  raw.write(2, 2, 'Someone else');
  Db.forgetAll();
  Db.withLock(() => assert.deepEqual(names(Db.readTable('Families')), ['Someone else'], 'fresh under the lock'));
  Db.forgetAll();
  let removedAt = -1;
  const cache = env.context.CacheService.getScriptCache;
  env.context.CacheService.getScriptCache = () => { const c = cache(); const r = c.removeAll; c.removeAll = (k) => { removedAt = env.events.length; return r(k); }; return c; };
  Db.update('Families', 'id', 'f1', { name: 'Beta' });
  env.context.CacheService.getScriptCache = cache;
  assert.equal(env.events[removedAt - 1], 'flush', 'dropped right after the flush');
  assert.ok(env.events.lastIndexOf('release') >= removedAt, 'and before the lock was released');
  Db.forgetAll();
  assert.deepEqual(names(Db.readTable('Families')), ['Beta'], 'the next request sees the write');
});

test('Db lookup cache: clearConfigCache drops every cached lookup tab', () => {
  const { Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.readTable('Families');
  raw.write(2, 2, 'Changed by hand');
  Db.clearConfigCache();
  Db.forgetAll();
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

test('Db memo: withLock forgets reads on entry, nested or not', () => {
  const { Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.readTable('Families');
  raw.write(2, 2, 'Someone else'); // another person's write while we waited for the lock
  Db.withLock(() => {
    assert.deepEqual(names(Db.readTable('Families')), ['Someone else'], 'fresh read after getting the lock');
    Db.withLock(() => { raw.write(2, 2, 'Nested'); });
    assert.deepEqual(names(Db.readTable('Families')), ['Nested'], 'fresh read after a nested lock');
    raw.write(2, 2, 'Setup-style write');
    Db.clearConfigCache(); // as setup() does after writing straight to the sheets (Families is a cached lookup tab)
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

// Batched writes (speed audit Q4): a run of updates reads the tab once, writes side-by-side columns together, and never
// touches the cells between them.
function countReads(env) {
  const n = { reads: 0, writes: 0 };
  const sheets = [...env.spreadsheet.sheets.values()];
  const Range = sheets[0].getRange(1, 1).constructor;
  const get = Range.prototype.getValues, set = Range.prototype.setValues, one = Range.prototype.setValue;
  Range.prototype.getValues = function () { n.reads++; return get.apply(this, arguments); };
  Range.prototype.setValues = function () { n.writes++; return set.apply(this, arguments); };
  Range.prototype.setValue = function () { n.writes++; return one.apply(this, arguments); };
  n.stop = () => { Object.assign(Range.prototype, { getValues: get, setValues: set, setValue: one }); };
  return n;
}

test('Db.update: many updates to one tab under one lock read it once', () => {
  const { env, Db } = setup();
  ['f1', 'f2', 'f3'].forEach((id) => Db.append('Families', { id, name: id, active: 'TRUE' }));
  Db.forgetAll();
  const n = countReads(env);
  try {
    Db.withLock(() => {
      ['f1', 'f2', 'f3'].forEach((id) => assert.equal(Db.update('Families', 'id', id, { name: id + '!' }), true));
      assert.equal(Db.update('Families', 'id', 'nope', { name: 'x' }), false);
      assert.deepEqual(names(Db.readTable('Families')), ['f1!', 'f2!', 'f3!'], 'read back without another read');
      Db.append('Families', { id: 'f4', name: 'Four', active: 'TRUE' });
      assert.equal(Db.update('Families', 'id', 'f4', { name: 'Four!' }), true, 'a row appended under the lock can be updated');
    });
  } finally { n.stop(); }
  assert.equal(n.reads, 1, 'one read of the tab');
  Db.forgetAll();
  env.cache.clear();
  assert.deepEqual(names(Db.readTable('Families')), ['f1!', 'f2!', 'f3!', 'Four!'], 'the sheet has every write');
});

test('Db.update: side-by-side columns go in one write; cells between changed columns are left alone', () => {
  const { env, Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  const raw = env.spreadsheet.getSheetByName('Families');
  const h = raw.rows[0];
  const idC = h.indexOf('id'), nameC = h.indexOf('name'), activeC = h.indexOf('active');
  // A value typed by hand in a column the update doesn't name must survive.
  const others = h.map((x, i) => i).filter((i) => ![idC, nameC, activeC].includes(i));
  others.forEach((i) => raw.write(2, i + 1, 'kept ' + i));
  Db.forgetAll();
  const n = countReads(env);
  try { assert.equal(Db.update('Families', 'id', 'f1', { name: 'Beta', active: 'FALSE', nope: 'x' }), true); } finally { n.stop(); }
  assert.equal(raw.cell(2, nameC + 1), 'Beta');
  assert.equal(raw.cell(2, activeC + 1), 'FALSE');
  assert.equal(raw.cell(2, idC + 1), 'f1', 'the key column is never written');
  others.forEach((i) => assert.equal(raw.cell(2, i + 1), 'kept ' + i));
  assert.equal(n.writes, Math.abs(nameC - activeC) === 1 ? 1 : 2, 'one write per run of side-by-side columns');
});

test('Db.update: opts.where and opts.all still pick the right rows', () => {
  const { Db } = setup();
  Db.append('UserScripts', { roster_id: 'r1', script_id: 's1', html: 'a' });
  Db.append('UserScripts', { roster_id: 'r1', script_id: 's2', html: 'b' });
  Db.append('UserScripts', { roster_id: 'r1', script_id: 's1', html: 'c' });
  assert.equal(Db.update('UserScripts', 'roster_id', 'r1', { html: 'z' }, { all: true, where: { script_id: 's1' } }), true);
  Db.forgetAll();
  assert.deepEqual(Array.from(Db.readTable('UserScripts'), (r) => r.html), ['z', 'b', 'z']);
  assert.equal(Db.update('UserScripts', 'roster_id', 'r1', { html: 'y' }, { where: { script_id: 's9' } }), false);
});

// PR #80 Gemini review: same-request reads after clearConfigCache, a lock boundary, or a failed write.
test('Db lookup cache: a read right after clearConfigCache in the same request goes to the sheet', () => {
  const { Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  Db.readTable('Families');
  raw.write(2, 2, 'Changed by hand');
  Db.clearConfigCache();
  assert.deepEqual(names(Db.readTable('Families')), ['Changed by hand']);
});

test('Db lookup cache: after a lock, lookups fetched before it are asked for again', () => {
  const { env, Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  Db.readTable('Families'); // cached for later requests
  Db.forgetAll();
  Db.readTable('Statuses'); // this request now holds every cached lookup, Families = Alpha
  raw.write(2, 2, 'Beta'); // another request saved and dropped the cached copy meanwhile
  env.cache.delete('tab:v1:Families');
  Db.withLock(() => {});
  assert.deepEqual(names(Db.readTable('Families')), ['Beta']);
});

test('Db.update: a write that fails leaves the in-memory copy as the sheet is', () => {
  const { env, Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  const Range = env.spreadsheet.getSheetByName('Families').getRange(1, 1).constructor;
  Db.withLock(() => {
    Db.readTable('Families');
    const set = Range.prototype.setValues;
    Range.prototype.setValues = () => { throw new Error('Sheets error'); };
    try { assert.throws(() => Db.update('Families', 'id', 'f1', { name: 'Beta' }), /Sheets error/); } finally { Range.prototype.setValues = set; }
    assert.deepEqual(names(Db.readTable('Families')), ['Alpha']);
  });
});

test('Db.appendRows: many rows in one write, formula-safe, kept in step with this request\u2019s reads', () => {
  const { env, Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  assert.equal(Db.appendRows('Families', [{ id: 'f2', name: '=Beta', active: 'TRUE', extra: 'x' }, { id: 'f3', name: 'Gamma' }]), 2);
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha', '=Beta', 'Gamma']);
  assert.equal(raw.cell(3, 2), "'=Beta"); // stored as text, never a formula
  assert.equal(raw.cell(4, 3), '');
  const fmts = raw.formats.filter((f) => f.row === 3);
  assert.deepEqual(fmts.map((f) => [f.numRows, f.f]), [[2, '@']]);
  assert.equal(Db.appendRows('Families', []), 0);
  assert.equal(env.lock.held, false);
});

// Speed review (Dec 20 2026): a save doesn't read again, after the lock, the tabs it just read and wrote under it.
test('Db memo: tabs read under the lock are kept after it, with this request\u2019s own writes', () => {
  const { env, Db } = setup();
  Db.append('Roster', { id: 'r1', email: 'one@example.com', first_name: 'One', role: 'student', active: 'TRUE' });
  Db.forgetAll();
  const sheet = env.spreadsheet.getSheetByName('Roster');
  Db.withLock(() => {
    Db.readTable('Roster');
    Db.append('Roster', { id: 'r2', email: 'two@example.com', first_name: 'Two', role: 'student', active: 'TRUE' });
    Db.update('Roster', 'id', 'r1', { first_name: 'Uno' });
  });
  let reads = 0;
  const real = sheet.getDataRange.bind(sheet);
  sheet.getDataRange = () => { reads++; return real(); };
  assert.deepEqual(Array.from(Db.readTable('Roster'), (r) => r.first_name), ['Uno', 'Two'], 'the lock\u2019s copy, with both writes');
  assert.equal(reads, 0, 'not read again after the lock');
  Db.withLock(() => { Db.readTable('Roster'); });
  assert.equal(reads, 1, 'the next lock reads it fresh');
});

test('Db memo: after code outside Db touched the sheet under the lock, everything is read again', () => {
  const { env, Db } = setup();
  Db.append('Roster', { id: 'r1', email: 'one@example.com', first_name: 'One', role: 'student', active: 'TRUE' });
  Db.forgetAll();
  Db.withLock(() => {
    Db.readTable('Roster');
    Db.open().getSheetByName('Roster').getRange(2, 3, 1, 1).setValues([['Written straight']]); // as setup() writes
  });
  assert.deepEqual(Array.from(Db.readTable('Roster'), (r) => r.first_name), ['Written straight']);
  Db.withLock(() => {
    Db.readTable('Roster');
    Db.sheet('Roster').getRange(2, 3, 1, 1).setValues([['Again']]);
  });
  assert.deepEqual(Array.from(Db.readTable('Roster'), (r) => r.first_name), ['Again']);
});

test('Db lookup cache: a lookup tab kept from the lock is never put in the shared cache (PR 99 review)', () => {
  const { env, Db, raw } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  Db.withLock(() => { Db.update('Families', 'id', 'f1', { name: 'Mine' }); }); // this request's write, kept after the lock
  raw.write(2, 2, 'Theirs'); // another request writes next, under its own lock, and drops the cached copy
  env.cache.clear();
  assert.deepEqual(names(Db.readTable('Families')), ['Mine'], 'this request still sees its own copy');
  Db.forgetAll(); // the next request
  assert.deepEqual(names(Db.readTable('Families')), ['Theirs'], 'the next request is not handed the older copy');
});

// S4 (Owner OK, Dec 20 2026): the Roster is kept in the shared 5-minute cache like the other small lists.
test('Db lookup cache: the Roster is cached between requests, and a save through Db shows at once', () => {
  const { env, Db } = setup();
  Db.append('Roster', { id: 'r1', email: 'one@example.com', first_name: 'One', role: 'student', active: 'TRUE' });
  Db.forgetAll();
  Db.readTable('Roster'); // read from the sheet and cached
  const sheet = env.spreadsheet.getSheetByName('Roster');
  let reads = 0;
  const real = sheet.getDataRange.bind(sheet);
  sheet.getDataRange = () => { reads++; return real(); };
  Db.forgetAll();
  assert.equal(Array.from(Db.readTable('Roster'), (r) => r.first_name)[0], 'One');
  assert.equal(reads, 0, 'the next request used the cached copy');
  Db.withLock(() => { Db.update('Roster', 'id', 'r1', { active: 'FALSE' }); });
  Db.forgetAll();
  assert.equal(Array.from(Db.readTable('Roster'), (r) => r.active)[0], 'FALSE', 'a save through Db is seen by the next request');
});

// S5 (speed review, Dec 20 2026): Db.batch holds writes back and sends them together when its function returns.
function sheetCalls(env) {
  const sh = [...env.spreadsheet.sheets.values()][0];
  const protos = [sh.getRange(1, 1).constructor.prototype, sh.getRangeList([]).constructor.prototype];
  const n = { writes: 0 }, saved = [];
  protos.forEach((P) => ['setValues', 'setValue'].forEach((k) => {
    if (!P[k]) return;
    const f = P[k]; saved.push([P, k, f]);
    P[k] = function () { n.writes++; return f.apply(this, arguments); };
  }));
  n.stop = () => saved.forEach(([P, k, f]) => { P[k] = f; });
  return n;
}
const tabRows = (env, name) => JSON.stringify(env.spreadsheet.getSheetByName(name).rows.map((r) => Array.from(r, (v) => (v === undefined ? '' : v))));

test('Db.batch: leaves the sheet exactly as one-at-a-time writes would, and reads inside it see its writes', () => {
  // The same random run of updates and appends on two copies: one write at a time, and in one batch.
  const run = (batched) => {
    const { env, Db } = setup();
    for (let i = 0; i < 12; i++) Db.append('Families', { id: 'f' + i, name: 'Fam ' + i, active: 'TRUE' });
    for (let i = 0; i < 12; i++) Db.append('Invites', { id: 'i' + i, first_name: 'P' + i, status_id: 'st-asked', updated_at: '' });
    Db.forgetAll();
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const seen = [];
    const work = () => {
      Db.readTable('Invites'); // read whole, like the refresh; Families and AuditLog are not read first
      for (let k = 0; k < 120; k++) {
        const op = rnd(6);
        if (op === 0) Db.update('Invites', 'id', 'i' + rnd(16), { status_id: 'st-registered', updated_at: 'T' + rnd(3) });
        else if (op === 1) Db.update('Invites', 'id', 'i' + rnd(16), { first_name: 'N' + k, last_name: '=X' + k });
        else if (op === 2) Db.append('Invites', { id: 'i' + (12 + rnd(4)), first_name: 'New' + k, status_id: 'st-asked' });
        else if (op === 3) Db.update('Families', 'id', 'f' + rnd(14), { name: 'Name ' + rnd(4) }, { all: true });
        else if (op === 4) Db.appendRows('Families', [{ id: 'f' + (12 + rnd(2)), name: 'Added ' + k, active: 'TRUE' }]);
        else Db.append('AuditLog', { at: 'k' + k, actor_id: 'r1', action: 'test', summary: 'step ' + k });
        if (k % 20 === 19) seen.push(JSON.stringify([Db.readTable('Invites'), Db.readTable('Families'), Db.readTable('AuditLog').length]));
      }
    };
    const n = sheetCalls(env);
    try { Db.withLock(() => (batched ? Db.batch(work) : work())); } finally { n.stop(); }
    return { env, seen, writes: n.writes };
  };
  const one = run(false), all = run(true);
  ['Invites', 'Families', 'AuditLog'].forEach((t) => assert.equal(tabRows(all.env, t), tabRows(one.env, t), t + ' ends the same'));
  assert.deepEqual(all.seen, one.seen, 'reads inside the batch saw every write so far');
  assert.ok(all.writes * 3 < one.writes, `far fewer writes (${all.writes} vs ${one.writes})`);
});

test('Db.batch: a value repeated on rows apart goes as one write; cells that didn’t change are never written', () => {
  const { env, Db } = setup();
  for (let i = 0; i < 10; i++) Db.append('Invites', { id: 'i' + i, first_name: 'P' + i, status_id: 'st-asked', notes: 'keep' });
  Db.forgetAll();
  const n = sheetCalls(env);
  try {
    Db.withLock(() => Db.batch(() => {
      ['i1', 'i4', 'i7', 'i9'].forEach((id) => Db.update('Invites', 'id', id, { status_id: 'st-registered' }));
    }));
  } finally { n.stop(); }
  assert.equal(n.writes, 1);
  const rows = Db.readTable('Invites');
  assert.deepEqual(rows.filter((r) => r.status_id === 'st-registered').map((r) => r.id), ['i1', 'i4', 'i7', 'i9']);
  assert.ok(rows.every((r) => r.notes === 'keep'));
});

test('Db.batch: if its function fails, nothing is written and the request reads the sheet again', () => {
  const { env, Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  const before = tabRows(env, 'Families') + tabRows(env, 'AuditLog');
  assert.throws(() => Db.withLock(() => Db.batch(() => {
    Db.update('Families', 'id', 'f1', { name: 'Changed' });
    Db.append('Families', { id: 'f2', name: 'Beta', active: 'TRUE' });
    Db.append('AuditLog', { at: 'now', action: 'test' });
    assert.deepEqual(names(Db.readTable('Families')), ['Changed', 'Beta']);
    throw new Error('stop');
  })), /stop/);
  assert.equal(tabRows(env, 'Families') + tabRows(env, 'AuditLog'), before, 'nothing reached the sheet');
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha'], 'the unwritten change is not used');
  assert.equal(env.lock.held, false);
});

test('Db.batch: code that writes without Db, or a nested lock, sees the held-back writes first', () => {
  const { env, Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  Db.withLock(() => Db.batch(() => {
    Db.update('Families', 'id', 'f1', { name: 'Held' });
    assert.equal(Db.sheet('Families').cell(2, 2), 'Held', 'written before code outside Db gets the tab');
    Db.append('AuditLog', { at: 'a', action: 'one' });
    Db.withLock(() => { Db.append('AuditLog', { at: 'b', action: 'two' }); });
    Db.append('AuditLog', { at: 'c', action: 'three' });
  }));
  assert.deepEqual(Array.from(Db.readTable('AuditLog'), (r) => r.action), ['one', 'two', 'three']);
});

// Review of PR 102: a failed batch writes nothing, also when the failure is inside a nested lock, and when held rows
// for a tab not read yet were read back before the failure.
test('Db.batch: a failure inside a nested lock writes nothing, even if the batch caught it', () => {
  const { env, Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  const before = tabRows(env, 'Families') + tabRows(env, 'AuditLog');
  assert.throws(() => Db.withLock(() => Db.batch(() => {
    Db.update('Families', 'id', 'f1', { name: 'Held' });
    Db.withLock(() => { Db.append('AuditLog', { at: 'x', action: 'inner' }); throw new Error('inner failed'); });
  })), /inner failed/);
  assert.throws(() => Db.withLock(() => Db.batch(() => {
    Db.update('Families', 'id', 'f1', { name: 'Held' });
    try { Db.withLock(() => { throw new Error('inner failed'); }); } catch (e) { /* caught by the batch's own code */ }
  })), /nothing was saved/);
  assert.equal(tabRows(env, 'Families') + tabRows(env, 'AuditLog'), before, 'nothing reached the sheet');
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha']);
  assert.equal(env.lock.held, false);
});

test('Db.batch: rows held for a tab not read yet stay unwritten when the tab is read, until the batch ends', () => {
  const { env, Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  const before = tabRows(env, 'Families');
  assert.throws(() => Db.withLock(() => Db.batch(() => {
    Db.append('Families', { id: 'f2', name: 'Beta', active: 'TRUE' }); // Families not read yet
    assert.deepEqual(names(Db.readTable('Families')), ['Alpha', 'Beta']);
    Db.update('Families', 'id', 'f2', { name: 'Beta 2' });
    assert.equal(tabRows(env, 'Families'), before, 'still unwritten after the read');
    throw new Error('stop');
  })), /stop/);
  assert.equal(tabRows(env, 'Families'), before);
  // And when it goes through, the rows land once, in order.
  Db.withLock(() => Db.batch(() => {
    Db.append('Families', { id: 'f2', name: 'Beta', active: 'TRUE' });
    Db.readTable('Families');
    Db.append('Families', { id: 'f3', name: 'Gamma', active: 'TRUE' });
    Db.update('Families', 'id', 'f2', { name: 'Beta 2' });
  }));
  Db.forgetAll();
  env.cache.clear();
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha', 'Beta 2', 'Gamma']);
});

// Follow-up review of PR 102: after a caught failure inside, nothing the batch held reaches the sheet, even through a
// later lock or raw access, and later writes in the same batch don't crash.
test('Db.batch: after a caught inner failure, a later lock or raw access writes nothing and appends still work', () => {
  const { env, Db } = setup();
  Db.append('Families', { id: 'f1', name: 'Alpha', active: 'TRUE' });
  Db.forgetAll();
  const before = tabRows(env, 'Families') + tabRows(env, 'AuditLog');
  assert.throws(() => Db.withLock(() => Db.batch(() => {
    Db.readTable('Families');
    Db.append('Families', { id: 'f2', name: 'Beta', active: 'TRUE' }); // held in the grid
    try { Db.withLock(() => { throw new Error('inner failed'); }); } catch (e) { /* caught */ }
    Db.withLock(() => { Db.append('AuditLog', { at: 'x', action: 'later' }); }); // a later lock that succeeds
    Db.sheet('Families'); // raw access
    Db.append('Families', { id: 'f3', name: 'Gamma', active: 'TRUE' }); // no crash
  })), /nothing was saved/);
  assert.equal(tabRows(env, 'Families') + tabRows(env, 'AuditLog'), before, 'nothing reached the sheet');
  // The next batch works normally.
  Db.withLock(() => Db.batch(() => { Db.append('Families', { id: 'f2', name: 'Beta', active: 'TRUE' }); }));
  Db.forgetAll();
  env.cache.clear();
  assert.deepEqual(names(Db.readTable('Families')), ['Alpha', 'Beta']);
});
