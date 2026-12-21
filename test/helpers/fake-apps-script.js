'use strict';
// A small in-memory stand-in for the Apps Script services the server code uses, so it can be tested in Node.
// It loads the real src/ files into one shared global scope, the way Apps Script does. Synthetic data only.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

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
  setFontWeight(w) { this.sheet.styles.push({ row: this.row, col: this.col, w }); return this; }
  setFontSize() { return this; }
  setFontColor() { return this; }
  setBackground() { return this; }
  setHorizontalAlignment() { return this; }
  setNote(n) { this.sheet.notes.push({ row: this.row, col: this.col, n }); return this; }
  setDataValidation(v) { this.sheet.validations.push({ row: this.row, col: this.col, numRows: this.numRows, v }); return this; }
}

// Sheet.getRangeList: single cells in A1 notation ("C12"), one value or number format for all of them.
class FakeRangeList {
  constructor(sheet, a1s) {
    this.cells = a1s.map((a1) => {
      const m = /^([A-Z]+)([0-9]+)$/.exec(a1);
      if (!m) throw new Error('getRangeList: only single cells here, got ' + a1);
      const col = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
      return { row: Number(m[2]), col };
    });
    this.sheet = sheet;
  }
  setValue(v) { this.cells.forEach(({ row, col }) => this.sheet.write(row, col, v)); return this; }
  setNumberFormat(f) { this.cells.forEach(({ row, col }) => this.sheet.formats.push({ row, col, numRows: 1, numCols: 1, f })); return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; this.frozen = 0; this.formats = []; this.formulas = []; this.styles = []; this.notes = []; this.validations = []; }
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
  getRangeList(a1s) { return new FakeRangeList(this, a1s); }
  // Like Apps Script: from A1 to the last row and column with data, at least one cell.
  getDataRange() { return new FakeRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  setFrozenRows(n) { this.frozen = n; }
  setColumnWidth() { return this; }
}

class FakeSpreadsheet {
  constructor(name = 'Tracker', id = 'fake-file') {
    this.sheets = new Map(); this.name = name; this.id = id; this.editors = []; this.failShare = false; this.owner = ''; this.timeZone = '';
  }
  getSheetByName(n) { return this.sheets.get(n) || null; }
  insertSheet(n) { const s = new FakeSheet(n); this.sheets.set(n, s); return s; }
  deleteSheet(sh) { this.sheets.delete(sh.name); }
  getId() { return this.id; }
  getOwner() { return this.owner ? { getEmail: () => this.owner } : null; }
  setSpreadsheetTimeZone(tz) { this.timeZone = tz; }
  getSheets() { return [...this.sheets.values()]; }
  getName() { return this.name; }
  getUrl() { return `https://docs.google.com/spreadsheets/d/${this.id}/edit`; }
  addEditor(email) { if (this.failShare) throw new Error('Invalid email'); this.editors.push(email); return this; }
}

const signed = (buf) => [...buf].map((b) => (b > 127 ? b - 256 : b));
function fakeBlob(buf, contentType = '') {
  return { buf, getBytes: () => signed(buf), getDataAsString: () => buf.toString('utf8'), getContentType: () => contentType };
}

/** A sheet someone else made, with one tab holding these values (row 1 = column names). */
function sheetFile(values, name = 'Club roster', id) {
  const ss = new FakeSpreadsheet(name, id);
  const tab = ss.insertSheet('Sheet1');
  values.forEach((line, r) => line.forEach((v, c) => { if (v !== '' && v !== undefined) tab.write(r + 1, c + 1, v); }));
  return ss;
}

// files: other spreadsheets by id (for the roster import). With files given, an id that is neither the tracker nor
// one of them can't be opened, as when a sheet isn't shared with the hub's account.
// bound: { owner, user } makes this a script bound to `spreadsheet` (the club template's copies): the sheet's owner, the
// Google account running the call ('' = an anonymous web-app visitor), a menu, dialogs, and project triggers.
function createEnv({ trackerId = 'fake-tracker', spreadsheet = new FakeSpreadsheet(), files = null, bound = null } = {}) {
  const props = new Map(trackerId ? [['TRACKER_ID', trackerId]] : []);
  const events = []; // order of lock and flush calls
  const cache = new Map();
  const lock = { waits: 0, releases: 0, held: false };
  const opened = [];
  const mail = []; // emails handed to MailApp
  const created = []; // spreadsheets made with SpreadsheetApp.create
  const globals = {
    SpreadsheetApp: {
      openById: (id) => {
        opened.push(id);
        if (files && files.has(id)) return files.get(id);
        if (files && id !== props.get('TRACKER_ID')) throw new Error('You do not have permission to access the requested document.');
        return spreadsheet;
      },
      flush: () => { events.push('flush'); },
      create: (name) => {
        const ss = new FakeSpreadsheet(name, 'made' + String(created.length).padStart(20, '0'));
        ss.insertSheet('Sheet1');
        created.push(ss);
        return ss;
      },
      newDataValidation: () => {
        const rule = {};
        const b = {
          requireValueInList: (list, dropdown) => { rule.list = list.slice(); rule.dropdown = dropdown; return b; },
          setAllowInvalid: (x) => { rule.allowInvalid = x; return b; },
          build: () => rule,
        };
        return b;
      },
    },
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
        // Like Apps Script, a value over 100 KB is refused.
        put: (k, v) => { if (String(v).length > 100 * 1024) throw new Error('Argument too large: value'); cache.set(k, v); },
        remove: (k) => { cache.delete(k); },
        getAll: (keys) => Object.fromEntries(keys.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
        removeAll: (keys) => { keys.forEach((k) => cache.delete(k)); },
      }),
    },
    HtmlService: {
      createHtmlOutputFromFile: (file) => ({ file, setWidth() { return this; }, setHeight() { return this; } }),
      createHtmlOutput: (html) => ({ html, setWidth() { return this; }, setHeight() { return this; } }),
    },
    MailApp: { sendEmail: (msg) => { mail.push(msg); } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Apps Script returns Java bytes (-128..127).
      computeDigest: (alg, text) => [...crypto.createHash(alg).update(String(text), 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
      getUuid: () => crypto.randomUUID(),
      // Blobs and gzip, with Java's signed bytes (-128..127) as Apps Script uses.
      newBlob: (data, contentType) => fakeBlob(typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data.map((b) => b & 255)), contentType),
      gzip: (blob) => fakeBlob(zlib.gzipSync(blob.buf), 'application/x-gzip'),
      ungzip: (blob) => fakeBlob(zlib.gunzipSync(blob.buf)),
      base64Encode: (bytes) => Buffer.from(typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes.map((b) => b & 255)).toString('base64'),
      base64Decode: (text) => signed(Buffer.from(String(text), 'base64')),
    },
  };
  const ui = { menus: [], alerts: [], dialogs: [] };
  const triggers = [];
  if (bound) {
    spreadsheet.owner = bound.owner || '';
    globals.SpreadsheetApp.getActiveSpreadsheet = () => spreadsheet;
    globals.SpreadsheetApp.getUi = () => ({
      createMenu: (name) => {
        const menu = { name, items: [] };
        const b = { addItem: (label, fn) => { menu.items.push([label, fn]); return b; }, addSeparator: () => b, addToUi: () => { ui.menus.push(menu); } };
        return b;
      },
      alert: (m) => { ui.alerts.push(m); },
      showModalDialog: (page, title) => { ui.dialogs.push({ page, title }); },
    });
    globals.Session = { getActiveUser: () => ({ getEmail: () => bound.user || '' }), getEffectiveUser: () => ({ getEmail: () => bound.owner || '' }) };
    globals.ScriptApp = {
      getProjectTriggers: () => triggers.map((t) => ({ t, getHandlerFunction: () => t.fn })),
      deleteTrigger: (handle) => { const i = triggers.indexOf(handle.t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (fn) => {
        const t = { fn };
        const b = { timeBased: () => b, everyDays: (n) => { t.days = n; return b; }, atHour: (h) => { t.hour = h; return b; },
          inTimezone: (tz) => { t.tz = tz; return b; }, create: () => { triggers.push(t); return t; } };
        return b;
      },
      getService: () => ({ getUrl: () => bound.url || null }),
    };
  }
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
  return { context, spreadsheet, props, cache, lock, opened, events, runSetup, mail, created, ui, triggers };
}

module.exports = { createEnv, FakeSpreadsheet, sheetFile };
