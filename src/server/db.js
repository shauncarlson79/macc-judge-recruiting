/**
 * Data access for the private tracker sheet.
 *
 * - The tracker is found through the TRACKER_ID Script Property (never in the repo).
 * - Columns are found by header name, so reordering columns in the sheet is safe.
 * - Every write holds the script lock, so two people saving at once can't collide.
 * - Cells are plain text; values that a spreadsheet would treat as a formula are stored as text.
 * - Nothing here logs or returns data to anyone; callers decide what a person may see.
 * - Speed: each request (one Apps Script execution) opens the spreadsheet once and reads each tab once. Reads are
 *   forgotten when the script lock begins, so anything checked under the lock is always fresh. When the lock ends, the
 *   tabs read under it are kept (Db's own writes keep them in step), so a save doesn't read them again to build its
 *   answer (speed review, Dec 20 2026). Code that writes to a sheet without Db (setup) makes the lock forget them.
 * - The small lists only an admin changes (LOOKUP_TABS, the Roster included) are also kept in the script cache for 5
 *   minutes, like Config, and all of them come back in one cache call. Reads under the lock always go to the sheet.
 *   A write through Db drops that tab's cached copy after the write is flushed (code that writes without Db drops them
 *   all); a hand edit in the sheet shows up within 5 minutes.
 * - Db.batch(fn), under the lock: fn's writes change this request's copy at once (so its reads see them) and reach
 *   the sheet together when fn returns, a few grouped writes per tab instead of one per row (speed review S5,
 *   Dec 20 2026). If fn fails, none of its writes are made.
 * - Db.dataVersion(): a stamp in the script cache that changes whenever a lock ends after a write to any tab a recruiter's
 *   hub is built from (everything but sign-ins, the log, organizations, and the scripts library), so a saved copy of a
 *   hub can tell it is out of date (speed review 3, Dec 29 2026). It changes after the write is flushed, so a copy made
 *   from the old rows is never stamped with the new version. A hand edit in the sheet doesn't change it.
 *   Db.readVersion() is the version from before the request's first read, so rows read before a save elsewhere are
 *   never stamped with the version that save made (review of PR 114).
 */
var Db = (function () {
  'use strict';

  var LOCK_WAIT_MS = 10000;
  var lockDepth = 0; // nested withLock calls share one lock
  var CONFIG_CACHE_KEY = 'config:v1';
  var CONFIG_CACHE_SECONDS = 300;
  // Roster joined them in the speed review (Owner OK, Dec 20 2026): every signed-in call reads it to check the session.
  // Saves and imports in the hub drop the copy at once; a hand edit in the sheet (such as making someone inactive)
  // takes up to 5 minutes to show.
  var LOOKUP_TABS = ['JudgeTypes', 'Relationships', 'ContactMethods', 'Statuses', 'OrgCategories', 'Families', 'Roster'];
  var LOOKUP_CACHE_PREFIX = 'tab:v1:';
  var LOOKUP_CACHE_SECONDS = 300;
  var VERSION_KEY = 'data-ver:v1';
  var VERSION_SECONDS = 6 * 60 * 60;
  // Tabs no hub is built from: a write to one of them (every sign-in writes Sessions) leaves saved hubs as they are.
  var HUB_FREE_TABS = ['Sessions', 'AuditLog', 'Organizations', 'OrgContacts', 'UserScripts', 'ScriptLibrary', 'Resources', 'Imports'];

  // Per-execution memory. Apps Script starts every request with fresh globals, so none of this outlives one request.
  // cached: the lookup tabs found in the script cache (null until first asked); dirty: lookup tabs written under the lock.
  // grids: each tab's cells as last read or written by this request, so a run of writes to one tab reads it once.
  // raw: something outside Db asked for the spreadsheet or a tab under the lock, so it may have written to it directly.
  // batch: the writes Db.batch is holding back, per tab (null outside a batch).
  // seen: the data version from before this request's first read, so everything it read is at least that new (see
  // readVersion).
  var memo = { ss: null, sheets: Object.create(null), tables: Object.create(null), grids: Object.create(null), cached: null, dirty: Object.create(null), raw: false, batch: null, batchBroken: false, changed: false, seen: null };

  /** Forgets every tab read (not the open spreadsheet). Called when the lock begins, and when it ends after raw access. */
  // The cached lookups go too: one fetched before the lock may be one another request has since changed and dropped.
  function forgetTables() { memo.tables = Object.create(null); memo.grids = Object.create(null); memo.cached = null; }

  /** Every cell of a tab (header row first), read once and then kept in step with this request's own writes. */
  function gridOf(name) {
    if (!memo.grids[name]) {
      stamp();
      memo.grids[name] = sheet(name).getDataRange().getValues();
      // Rows a batch is holding back for this tab join the grid, still unwritten, so a failed batch writes none of them
      // (review of PR 102).
      var t = memo.batch && memo.batch[name];
      if (t && t.appendFrom && !t.inGrid) {
        var grid = memo.grids[name];
        t.appendFrom = grid.length + 1; // the data range ends at the last row with data, where the held rows go
        t.rows.forEach(function (r) { grid.push(r); });
        t.rows = [];
        t.inGrid = true;
        t.headers = null;
      }
    }
    return memo.grids[name];
  }

  /** Trimmed header names from a grid; none when the header row is blank (an empty tab reads as one blank cell). */
  function gridHeaders(grid) {
    var headers = (grid[0] || []).map(function (h) { return String(h).trim(); });
    return headers.some(Boolean) ? headers : [];
  }

  /**
   * Db's own writes. They keep this request's grids and reads in step themselves, so inside an outer lock they skip
   * withLock's nested-exit forget (which is for code that writes straight to a sheet, like setup).
   */
  function locked(fn) { return lockDepth > 0 ? fn() : withLock(fn); }

  /** Forgets everything, as a new request would. Tests call it between browser calls. */
  function forgetAll() { memo = { ss: null, sheets: Object.create(null), tables: Object.create(null), grids: Object.create(null), cached: null, dirty: Object.create(null), raw: false, batch: null, batchBroken: false, changed: false, seen: null }; }

  function isLookup(name) { return LOOKUP_TABS.indexOf(name) >= 0; }

  /** Every lookup tab's cached rows, from one cache call per request. A damaged entry counts as missing. */
  function cachedLookups() {
    if (memo.cached) return memo.cached;
    stamp();
    memo.cached = Object.create(null);
    var hits = CacheService.getScriptCache().getAll(LOOKUP_TABS.map(function (n) { return LOOKUP_CACHE_PREFIX + n; })) || {};
    LOOKUP_TABS.forEach(function (n) {
      var raw = hits[LOOKUP_CACHE_PREFIX + n];
      if (!raw) return;
      try {
        var rows = JSON.parse(raw);
        if (Array.isArray(rows)) memo.cached[n] = rows;
      } catch (e) { /* read the sheet instead */ }
    });
    return memo.cached;
  }

  /** A write to a lookup tab: forget its copies now, and drop the shared cache entry once the write is flushed. */
  function lookupWritten(name) {
    if (HUB_FREE_TABS.indexOf(name) < 0) memo.changed = true; // every Db write passes here; the version moves at the lock's end
    if (!isLookup(name)) return;
    if (memo.cached) delete memo.cached[name];
    if (lockDepth > 0) memo.dirty[name] = true; // outside a lock the caller drops the shared entry itself
  }

  function dropLookupCache(names) {
    if (names.length) CacheService.getScriptCache().removeAll(names.map(function (n) { return LOOKUP_CACHE_PREFIX + n; }));
  }

  function open() {
    if (memo.ss) return memo.ss;
    var id = PropertiesService.getScriptProperties().getProperty('TRACKER_ID');
    if (!id) throw new Error('Setup needed: add the TRACKER_ID script property (see docs/deploy.md Part A).');
    memo.ss = SpreadsheetApp.openById(id);
    return memo.ss;
  }

  function sheet(name, ss) {
    if (!ss && memo.sheets[name]) return memo.sheets[name];
    var s = (ss || open()).getSheetByName(name);
    if (!s) throw new Error('The "' + name + '" tab is missing. Run setup() from the Apps Script editor.');
    if (!ss) memo.sheets[name] = s;
    return s;
  }

  function headersOf(sh) {
    var cols = sh.getLastColumn();
    if (cols === 0) return [];
    return sh.getRange(1, 1, 1, cols).getValues()[0].map(function (h) { return String(h).trim(); });
  }

  function isDate(v) {
    return Object.prototype.toString.call(v) === '[object Date]';
  }

  /**
   * Converts a value to the text stored in a cell. Text starting with = + - @ or ' gets one leading apostrophe,
   * so the sheet never treats it as a formula. fromCell() removes exactly one, so values round-trip.
   */
  function toCell(value) {
    if (value === null || value === undefined) return '';
    if (value === true) return 'TRUE';
    if (value === false) return 'FALSE';
    if (isDate(value)) return value.toISOString();
    var s = String(value);
    return /^[=+\-@']/.test(s) ? "'" + s : s;
  }

  /** Converts a cell back to the app's text form, including values someone pasted into the sheet by hand. */
  function fromCell(value) {
    if (value === true) return 'TRUE';
    if (value === false) return 'FALSE';
    if (isDate(value)) return Goals.todayIn(Goals.DEFAULT_TZ, value); // a pasted date: YYYY-MM-DD in the default time zone
    var s = value === null || value === undefined ? '' : String(value);
    return s.charAt(0) === "'" ? s.slice(1) : s;
  }

  /**
   * Runs fn while holding the script lock. Pending sheet writes are flushed before the lock is released, so the
   * next person to get the lock sees them. Nested calls reuse the outer lock.
   */
  function withLock(fn) {
    if (lockDepth > 0) {
      lockDepth++;
      var ok = false;
      try {
        var res = fn();
        ok = true;
        return res;
      } finally {
        lockDepth--;
        // fn may have written straight to a sheet, so the batch's held writes go first and every read is forgotten.
        // If fn failed inside a batch, the batch writes nothing at all (review of PR 102).
        try {
          if (ok) flushBatch(); else breakBatch();
        } catch (e) {
          breakBatch(); // a flush that failed partway: the rest is dropped too
          throw e;
        } finally { forgetTables(); }
      }
    }
    var lock = LockService.getScriptLock();
    lock.waitLock(LOCK_WAIT_MS);
    lockDepth = 1;
    forgetTables(); // someone else may have written while we waited
    memo.raw = false;
    // Rows this request read before the lock (a session's roster, say) are still in use after it. They match the
    // version now only if no one saved since this request's first read (review of PR 114).
    var before = memo.seen, now = '';
    try { now = dataVersion(); } catch (e) { now = ''; }
    var inStep = !!now && (before === null || before === now);
    if (inStep) memo.seen = now;
    try {
      return fn();
    } finally {
      // Tabs read under the lock are kept for the rest of this request: Db's writes kept them in step. A write made
      // straight to a sheet (setup) can't be tracked, so then everything is read again.
      if (memo.raw) { // and their shared copies go too, after the flush below
        forgetTables();
        LOOKUP_TABS.forEach(function (n) { memo.dirty[n] = true; });
        memo.changed = true;
      }
      memo.cached = null; // lookups come from the sheet or the shared cache again, as before the lock
      try { SpreadsheetApp.flush(); } finally {
        lockDepth = 0;
        // After the flush, so no one can cache the old rows again between our write and its save.
        var dirty = Object.keys(memo.dirty);
        memo.dirty = Object.create(null);
        var changed = memo.changed;
        memo.changed = false;
        try { dropLookupCache(dirty); } finally {
          try {
            if (changed) {
              var made = newVersion();
              // This request's rows are now those of its own version, if they were in step before its writes.
              if (inStep && made) memo.seen = made;
            }
          } finally { lock.releaseLock(); }
        }
      }
    }
  }

  /**
   * All data rows as objects keyed by header. Blank rows are skipped. Headers and rows come from one read, and the
   * result is reused for the rest of the request (see the top of this file). Callers get their own copies.
   */
  function readTable(name) {
    var rows = memo.tables[name];
    if (!rows && lockDepth === 0 && isLookup(name)) rows = cachedLookups()[name]; // under the lock: always the sheet
    if (!rows) {
      // Only a copy read from the sheet just now may go in the shared cache: one kept from this request's lock may
      // already be older than another request's write (review of PR 99).
      var fresh = !memo.grids[name];
      var values = gridOf(name);
      var headers = gridHeaders(values);
      rows = !headers.length ? [] : values.slice(1)
        .filter(function (row) { return row.some(function (c) { return fromCell(c) !== ''; }); })
        .map(function (row) {
          var obj = {};
          headers.forEach(function (h, i) { if (h) obj[h] = fromCell(row[i]); });
          return obj;
        });
      memo.tables[name] = rows;
      if (fresh && lockDepth === 0 && isLookup(name)) {
        try { CacheService.getScriptCache().put(LOOKUP_CACHE_PREFIX + name, JSON.stringify(rows), LOOKUP_CACHE_SECONDS); } catch (e) { /* too big to cache: fine */ }
      }
    }
    return rows.map(function (r) {
      var copy = {};
      Object.keys(r).forEach(function (k) { copy[k] = r[k]; });
      return copy;
    });
  }

  /** Appends one row. Unknown keys are ignored; missing keys become blank. */
  function append(name, obj) {
    return locked(function () {
      var sh = sheet(name);
      // A tab this request already read is not read again (AuditLog and Sessions, never read whole, use the header row).
      var grid = memo.grids[name] || null;
      var held = memo.batch && memo.batch[name] && memo.batch[name].headers; // a batch reads the header row once
      var headers = grid ? gridHeaders(grid) : held || headersOf(sh);
      if (headers.length === 0) throw new Error('The "' + name + '" tab has no header row. Run setup() from the Apps Script editor.');
      var row = headers.map(function (h) { return toCell(obj[h]); });
      delete memo.tables[name]; // a write always drops this tab's cached read, also inside an outer lock
      lookupWritten(name);
      if (memo.batch) { holdRows(name, sh, grid, headers, [row]); return true; }
      var range = sh.getRange((grid ? grid.length : sh.getLastRow()) + 1, 1, 1, headers.length);
      range.setNumberFormat('@');
      range.setValues([row]);
      if (grid) grid.push(row.slice());
      return true;
    });
  }

  /**
   * Appends many rows in one write (bulk imports), so the lock is held briefly and the rows land together or not at
   * all. Same rules as append: unknown keys are ignored, missing keys become blank, cells are plain text.
   */
  function appendRows(name, objs) {
    if (!objs || !objs.length) return 0;
    return locked(function () {
      var sh = sheet(name);
      var grid = memo.grids[name] || null;
      var held = memo.batch && memo.batch[name] && memo.batch[name].headers;
      var headers = grid ? gridHeaders(grid) : held || headersOf(sh);
      if (headers.length === 0) throw new Error('The "' + name + '" tab has no header row. Run setup() from the Apps Script editor.');
      var rows = objs.map(function (obj) { return headers.map(function (h) { return toCell(obj[h]); }); });
      delete memo.tables[name];
      lookupWritten(name);
      if (memo.batch) { holdRows(name, sh, grid, headers, rows); return rows.length; }
      var range = sh.getRange((grid ? grid.length : sh.getLastRow()) + 1, 1, rows.length, headers.length);
      range.setNumberFormat('@');
      range.setValues(rows);
      if (grid) rows.forEach(function (r) { grid.push(r.slice()); });
      return rows.length;
    });
  }

  /**
   * Updates the first row whose keyField equals keyValue (every matching row with opts.all).
   * opts.where adds more columns that must match too (for tabs keyed by two columns, like UserScripts).
   * Returns false if no row matched.
   */
  function update(name, keyField, keyValue, patch, opts) {
    var all = Boolean(opts && opts.all);
    var target = keyValue === null || keyValue === undefined ? '' : String(keyValue).trim();
    if (target === '') return false; // never match blank rows
    return locked(function () {
      delete memo.tables[name]; // a write always drops this tab's cached read, also inside an outer lock
      lookupWritten(name);
      var sh = sheet(name);
      var grid = gridOf(name); // one read for the headers, keys, and where-columns, reused by the next write to this tab
      var headers = gridHeaders(grid);
      var keyCol = headers.indexOf(keyField);
      if (keyCol < 0) throw new Error('The "' + name + '" tab has no "' + keyField + '" column.');
      var where = (opts && opts.where) || null;
      var also = function (cells) {
        return !where || Object.keys(where).every(function (k) {
          var c = headers.indexOf(k);
          return c >= 0 && fromCell(cells[c]).trim() === String(where[k] == null ? '' : where[k]).trim();
        });
      };
      // The columns to change, in sheet order, grouped into runs of side-by-side columns: one write per run, and the
      // cells between two runs are never touched.
      var cols = Object.keys(patch).map(function (k) { return k === keyField ? -1 : headers.indexOf(k); })
        .filter(function (c, i, all) { return c >= 0 && all.indexOf(c) === i; })
        .sort(function (a, b) { return a - b; });
      var valueAt = Object.create(null);
      Object.keys(patch).forEach(function (k) { var c = headers.indexOf(k); if (c >= 0 && k !== keyField) valueAt[c] = toCell(patch[k]); });
      var runs = [];
      cols.forEach(function (c) {
        var last = runs[runs.length - 1];
        if (last && last.end === c - 1) last.end = c; else runs.push({ start: c, end: c });
      });
      var matched = false;
      for (var i = 1; i < grid.length; i++) {
        var cells = grid[i];
        if (fromCell(cells[keyCol]).trim() === target && also(cells)) { // both sides trimmed, like Stats.series
          if (memo.batch) holdCells(name, i + 1, cells, cols, valueAt);
          else runs.forEach(function (r) {
            var values = [];
            for (var c = r.start; c <= r.end; c++) values.push(valueAt[c]);
            sh.getRange(i + 1, r.start + 1, 1, values.length).setNumberFormat('@').setValues([values]);
            for (var k = r.start; k <= r.end; k++) cells[k] = valueAt[k]; // only once the write went through
          });
          matched = true;
          if (!all) return true;
        }
      }
      return matched;
    });
  }

  // ---- Db.batch (speed review S5) ----

  function batchTab(name) {
    if (!memo.batch[name]) memo.batch[name] = { appendFrom: 0, width: 0, headers: null, inGrid: false, rows: [], cells: Object.create(null) };
    return memo.batch[name];
  }

  /** Appended rows held back: in this request's grid when the tab was read, else in the batch itself. */
  function holdRows(name, sh, grid, headers, rows) {
    var t = batchTab(name);
    if (!t.appendFrom) {
      t.appendFrom = (grid ? grid.length : sh.getLastRow()) + 1;
      t.width = headers.length;
      t.headers = grid ? null : headers;
      t.inGrid = !!grid;
    }
    rows.forEach(function (r) { if (t.inGrid) grid.push(r.slice()); else t.rows.push(r.slice()); });
  }

  /** An update held back: the grid row changes now; the sheet gets the changed cells when the batch ends. */
  function holdCells(name, sheetRow, cells, cols, valueAt) {
    var t = batchTab(name);
    cols.forEach(function (c) { cells[c] = valueAt[c]; });
    if (t.appendFrom && t.inGrid && sheetRow >= t.appendFrom) return; // a row appended in this batch: written whole
    var held = t.cells[sheetRow] || (t.cells[sheetRow] = Object.create(null));
    cols.forEach(function (c) { held[c] = valueAt[c]; });
  }

  function colLetters(c) { // 0-based column to A1 letters
    var s = '';
    for (var n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }

  /** Runs of side-by-side columns in one row: [{ row, start, end, values }]. */
  function rowRuns(row, cols, valueOf) {
    var out = [];
    cols.forEach(function (c) {
      var last = out[out.length - 1];
      if (last && last.end === c - 1) { last.end = c; last.values.push(valueOf(c)); } else out.push({ row: row, start: c, end: c, values: [valueOf(c)] });
    });
    return out;
  }

  /**
   * Writes held-back cells in few calls: runs of the same columns on rows next to each other go as one block; a value
   * repeated down a column on rows apart (an "updated_at" or a status) goes as one range list; the rest row by row.
   * Cells that didn't change are never written.
   */
  function writeCells(sh, held) {
    var segs = [];
    Object.keys(held).map(Number).sort(function (a, b) { return a - b; }).forEach(function (row) {
      var cols = Object.keys(held[row]).map(Number).sort(function (a, b) { return a - b; });
      segs = segs.concat(rowRuns(row, cols, function (c) { return held[row][c]; }));
    });
    segs.sort(function (a, b) { return a.start - b.start || a.end - b.end || a.row - b.row; });
    var blocks = [];
    segs.forEach(function (sg) {
      var last = blocks[blocks.length - 1];
      if (last && last.start === sg.start && last.end === sg.end && last.row + last.values.length === sg.row) last.values.push(sg.values);
      else blocks.push({ row: sg.row, start: sg.start, end: sg.end, values: [sg.values] });
    });
    var groups = Object.create(null), order = [], single = Object.create(null);
    blocks.forEach(function (b) {
      if (b.values.length > 1) { // rows next to each other: one block
        sh.getRange(b.row, b.start + 1, b.values.length, b.end - b.start + 1).setNumberFormat('@').setValues(b.values);
        return;
      }
      b.values[0].forEach(function (v, k) {
        var key = (b.start + k) + '|' + v;
        if (!groups[key]) { groups[key] = { col: b.start + k, value: v, rows: [] }; order.push(key); }
        groups[key].rows.push(b.row);
      });
    });
    order.forEach(function (key) {
      var g = groups[key];
      if (g.rows.length === 1) { (single[g.rows[0]] || (single[g.rows[0]] = Object.create(null)))[g.col] = g.value; return; }
      for (var i = 0; i < g.rows.length; i += 200) { // a few hundred ranges per call at most
        var a1 = g.rows.slice(i, i + 200).map(function (r) { return colLetters(g.col) + r; });
        sh.getRangeList(a1).setNumberFormat('@').setValue(g.value);
      }
    });
    Object.keys(single).map(Number).sort(function (a, b) { return a - b; }).forEach(function (row) {
      var cols = Object.keys(single[row]).map(Number).sort(function (a, b) { return a - b; });
      rowRuns(row, cols, function (c) { return single[row][c]; }).forEach(function (r) {
        sh.getRange(row, r.start + 1, 1, r.values.length).setNumberFormat('@').setValues([r.values]);
      });
    });
  }

  /** Writes one tab's held-back rows and cells. */
  function flushTab(name) {
    var t = memo.batch[name];
    delete memo.batch[name];
    var sh = sheet(name);
    if (t.appendFrom) {
      var grid = memo.grids[name];
      var rows = !t.inGrid ? t.rows : (grid || []).slice(t.appendFrom - 1).map(function (r) { return r.slice(0, t.width); });
      if (rows.length) sh.getRange(t.appendFrom, 1, rows.length, t.width).setNumberFormat('@').setValues(rows);
    }
    writeCells(sh, t.cells);
  }

  function flushBatch() {
    if (!memo.batch || memo.batchBroken) return; // a broken batch writes nothing more
    Object.keys(memo.batch).forEach(flushTab);
  }

  /** A step inside a batch failed: drop what it holds (its grids are forgotten next) and make the batch fail at its end. */
  function breakBatch() {
    if (!memo.batch) return;
    memo.batch = Object.create(null);
    memo.batchBroken = true;
  }

  /**
   * Runs fn (under the lock) with Db's writes held back and then written together. Reads inside fn see the writes at
   * once. If fn or a write fails, this request forgets what it read, so nothing unwritten is used. Nested: joins.
   */
  function batch(fn) {
    return locked(function () {
      if (memo.batch) return fn();
      memo.batch = Object.create(null);
      memo.batchBroken = false;
      try {
        var out = fn();
        // A step that failed inside (and was caught) may have left the held writes half done: write none of them.
        if (memo.batchBroken) throw new Error('A step of this save failed, so nothing was saved. Please try again.');
        flushBatch();
        return out;
      } catch (e) {
        forgetTables(); // the grids hold writes that never reached the sheet
        throw e;
      } finally {
        memo.batch = null;
        memo.batchBroken = false;
      }
    });
  }

  /** Typed settings from the Config tab, cached for 5 minutes. */
  function config() {
    stamp();
    var cache = CacheService.getScriptCache();
    var hit = cache.get(CONFIG_CACHE_KEY);
    if (hit) return JSON.parse(hit);
    var parsed = Schema.parseConfig(readTable('Config'));
    cache.put(CONFIG_CACHE_KEY, JSON.stringify(parsed), CONFIG_CACHE_SECONDS);
    return parsed;
  }

  /** The current data version (see the top of this file); one is made when the cache has none. */
  function dataVersion() {
    var c = CacheService.getScriptCache();
    var v = c.get(VERSION_KEY);
    if (v) return v;
    v = Utilities.getUuid();
    c.put(VERSION_KEY, v, VERSION_SECONDS);
    return v;
  }

  /** A new data version. If the cache refuses it, the old one is dropped instead, so no saved hub still matches. */
  function newVersion() {
    var c = CacheService.getScriptCache(), v = Utilities.getUuid();
    try { c.put(VERSION_KEY, v, VERSION_SECONDS); return v; } catch (e) {
      try { c.remove(VERSION_KEY); } catch (e2) { /* the saved hubs expire within 5 minutes */ }
      return '';
    }
  }

  /** Notes the data version before this request's first read (see seen). */
  function stamp() {
    if (memo.seen !== null) return;
    try { memo.seen = dataVersion(); } catch (e) { memo.seen = ''; }
  }

  /**
   * The version every row this request has read is at least as new as: the one from before its first read, or its
   * own after a save it was in step for. A copy built from those rows and stamped with it can't look newer than it is
   * (review of PR 114). Empty when the version couldn't be read: then nothing is saved.
   */
  function readVersion() {
    stamp();
    return memo.seen;
  }

  /** Drops the cached Config and lookup tabs (setup and settings saves call it). */
  function clearConfigCache() {
    flushBatch(); // rows held back for these tabs live in the grids dropped below
    CacheService.getScriptCache().remove(CONFIG_CACHE_KEY);
    delete memo.tables.Config; // the next config() reads the tab again
    delete memo.grids.Config;
    LOOKUP_TABS.forEach(function (n) { delete memo.tables[n]; delete memo.grids[n]; lookupWritten(n); }); // and again after the lock's flush, under it
    dropLookupCache(LOOKUP_TABS);
  }

  /** open() and sheet() for code outside Db, which may write without Db: the lock then forgets its reads (see raw). */
  // Writes held back by a batch go first, so code outside Db sees them (those, unlike the rest, are then written even if
  // the batch fails later; nothing that runs in a batch today asks for the raw sheet).
  function openRaw() { memo.raw = true; flushBatch(); return open(); }
  function sheetRaw(name, ss) { memo.raw = true; flushBatch(); return sheet(name, ss); }

  return {
    open: openRaw,
    sheet: sheetRaw,
    headersOf: headersOf,
    toCell: toCell,
    fromCell: fromCell,
    withLock: withLock,
    readTable: readTable,
    append: append,
    appendRows: appendRows,
    update: update,
    batch: batch,
    config: config,
    clearConfigCache: clearConfigCache,
    dataVersion: dataVersion,
    readVersion: readVersion,
    forgetAll: forgetAll
  };
})();
