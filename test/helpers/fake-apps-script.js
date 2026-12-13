'use strict';
// A small in-memory stand-in for the Apps Script services the server code uses, so it can be tested in Node.
// It loads the real src/ files into one shared global scope, the way Apps Script does. Synthetic data only.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

class FakeRange {
  constructor(sheet, row, col, numRows = 1, numCols = 1) {
    Object.assign(this, { sheet, row, col, numRows, numCols });
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const line = [];
      for (let c = 0; c < this.numCols; c++) line.push(this.sheet.cell(this.row + r, this.col + c));
      out.push(line);
    }
    return out;
  }
  setValues(values) {
    if (values.length !== this.numRows || values.some((l) => l.length !== this.numCols)) {
      throw new Error('setValues: size does not match the range');
    }
    values.forEach((line, r) => line.forEach((v, c) => this.sheet.write(this.row + r, this.col + c, v)));
    return this;
  }
  setValue(v) { this.sheet.write(this.row, this.col, v); return this; }
  setNumberFormat(f) { this.sheet.formats.push({ row: this.row, col: this.col, numRows: this.numRows, numCols: this.numCols, f }); return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; this.frozen = 0; this.formats = []; this.formulas = []; }
  cell(r, c) { return (this.rows[r - 1] && this.rows[r - 1][c - 1] !== undefined) ? this.rows[r - 1][c - 1] : ''; }
  write(r, c, v) {
    if (v instanceof Date || typeof v === 'boolean') { this.ensure(r); this.rows[r - 1][c - 1] = v; return; } // pasted values
    const s = v === null || v === undefined ? '' : String(v);
    if (s.startsWith('=')) this.formulas.push({ r, c, s }); // a real sheet would evaluate this
    // Cells are formatted as plain text, where Google Sheets keeps a leading apostrophe as part of the value.
    this.ensure(r);
    this.rows[r - 1][c - 1] = s;
  }
  ensure(r) { while (this.rows.length < r) this.rows.push([]); }
  getLastRow() {
    for (let r = this.rows.length; r > 0; r--) if ((this.rows[r - 1] || []).some((v) => v !== '' && v !== undefined)) return r;
    return 0;
  }
  getLastColumn() {
    let max = 0;
    this.rows.forEach((line) => line.forEach((v, i) => { if (v !== '' && v !== undefined) max = Math.max(max, i + 1); }));
    return max;
  }
  getMaxRows() { return Math.max(1000, this.rows.length); }
  getRange(row, col, numRows, numCols) { return new FakeRange(this, row, col, numRows, numCols); }
  // Like Apps Script: from A1 to the last row and column with data, at least one cell.
  getDataRange() { return new FakeRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  setFrozenRows(n) { this.frozen = n; }
}

class FakeSpreadsheet {
  constructor() { this.sheets = new Map(); }
  getSheetByName(n) { return this.sheets.get(n) || null; }
  insertSheet(n) { const s = new FakeSheet(n); this.sheets.set(n, s); return s; }
}

function createEnv({ trackerId = 'fake-tracker', spreadsheet = new FakeSpreadsheet() } = {}) {
  const props = new Map(trackerId ? [['TRACKER_ID', trackerId]] : []);
  const events = []; // order of lock and flush calls
  const cache = new Map();
  const lock = { waits: 0, releases: 0, held: false };
  const opened = [];
  const mail = []; // emails handed to MailApp
  const globals = {
    SpreadsheetApp: { openById: (id) => { opened.push(id); return spreadsheet; }, flush: () => { events.push('flush'); } },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        getProperties: () => Object.fromEntries(props),
        setProperty: (k, v) => { props.set(k, String(v)); },
        deleteProperty: (k) => { props.delete(k); },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => { if (lock.held) throw new Error('lock already held'); lock.held = true; lock.waits++; events.push('lock'); },
        releaseLock: () => { lock.held = false; lock.releases++; events.push('release'); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => { cache.set(k, v); },
        remove: (k) => { cache.delete(k); },
        getAll: (keys) => Object.fromEntries(keys.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
        removeAll: (keys) => { keys.forEach((k) => cache.delete(k)); },
      }),
    },
    HtmlService: {},
    MailApp: { sendEmail: (msg) => { mail.push(msg); } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Apps Script returns Java bytes (-128..127).
      computeDigest: (alg, text) => [...crypto.createHash(alg).update(String(text), 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
      getUuid: () => crypto.randomUUID(),
    },
  };
  const context = vm.createContext({ ...globals });
  const root = path.join(__dirname, '..', '..', 'src');
  // Every .js file under src/, in the same order scripts/deploy.mjs uploads them to Apps Script (each folder sorted by
  // name, walked depth-first), so a file that needs another one too early fails here, not after a deploy.
  const ordered = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.(js|gs)$/.test(name)) ordered.push(path.relative(root, p).split(path.sep).join('/'));
    }
  };
  walk(root);
  for (const rel of ordered) {
    vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), context, { filename: rel });
  }
  // Apps Script starts every browser call with fresh globals, so Db's per-request memory is cleared before each one
  // (browser-callable functions are the top-level ones not ending in "_", as test/schema.test.js pins).
  // Only the outermost call starts a new request: one top-level function calling another keeps the memo, as in Apps Script.
  let callDepth = 0;
  for (const k of Object.keys(context)) {
    if (typeof context[k] === 'function' && !k.endsWith('_') && !(k in globals)) {
      const real = context[k];
      context[k] = function () {
        if (callDepth === 0) context.Db.forgetAll();
        callDepth++;
        try { return real.apply(this, arguments); } finally { callDepth--; }
      };
    }
  }
  // Runs setup() the way the Owner does: set the one-time ALLOW_SETUP flag first.
  const runSetup = () => { props.set('ALLOW_SETUP', 'yes'); return context.setup(); };
  return { context, spreadsheet, props, cache, lock, opened, events, runSetup, mail };
}

module.exports = { createEnv, FakeSpreadsheet };
