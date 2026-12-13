/**
 * Data access for the private tracker sheet.
 *
 * - The tracker is found through the TRACKER_ID Script Property (never in the repo).
 * - Columns are found by header name, so reordering columns in the sheet is safe.
 * - Every write holds the script lock, so two people saving at once can't collide.
 * - Cells are plain text; values that a spreadsheet would treat as a formula are stored as text.
 * - Nothing here logs or returns data to anyone; callers decide what a person may see.
 * - Speed: each request (one Apps Script execution) opens the spreadsheet once and reads each tab once. A tab read is
 *   reused until a write or the script lock begins or ends, so anything checked under the lock is always fresh.
 * - The small lists only an admin changes (LOOKUP_TABS) are also kept in the script cache for 5 minutes, like Config,
 *   and all of them come back in one cache call. Reads under the lock always go to the sheet. A write through Db drops
 *   that tab's cached copy after the write is flushed; a hand edit in the sheet shows up within 5 minutes.
 */
var Db = (function () {
  'use strict';

  var LOCK_WAIT_MS = 10000;
  var lockDepth = 0; // nested withLock calls share one lock
  var CONFIG_CACHE_KEY = 'config:v1';
  var CONFIG_CACHE_SECONDS = 300;
  var LOOKUP_TABS = ['JudgeTypes', 'Relationships', 'ContactMethods', 'Statuses', 'OrgCategories', 'Families'];
  var LOOKUP_CACHE_PREFIX = 'tab:v1:';
  var LOOKUP_CACHE_SECONDS = 300;

  // Per-execution memory. Apps Script starts every request with fresh globals, so none of this outlives one request.
  // cached: the lookup tabs found in the script cache (null until first asked); dirty: lookup tabs written under the lock.
  var memo = { ss: null, sheets: Object.create(null), tables: Object.create(null), cached: null, dirty: Object.create(null) };

  /** Forgets every tab read (not the open spreadsheet). Called whenever the lock begins or ends. */
  function forgetTables() { memo.tables = Object.create(null); }

  /** Forgets everything, as a new request would. Tests call it between browser calls. */
  function forgetAll() { memo = { ss: null, sheets: Object.create(null), tables: Object.create(null), cached: null, dirty: Object.create(null) }; }

  function isLookup(name) { return LOOKUP_TABS.indexOf(name) >= 0; }

  /** Every lookup tab's cached rows, from one cache call per request. A damaged entry counts as missing. */
  function cachedLookups() {
    if (memo.cached) return memo.cached;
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
    if (!isLookup(name)) return;
    if (memo.cached) delete memo.cached[name];
    memo.dirty[name] = true;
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
    if (isDate(value)) return Goals.todayIn(Goals.DEFAULT_TZ, value); // a pasted date: YYYY-MM-DD in Moorhead time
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
      try { return fn(); } finally { lockDepth--; forgetTables(); } // fn may have written straight to a sheet
    }
    var lock = LockService.getScriptLock();
    lock.waitLock(LOCK_WAIT_MS);
    lockDepth = 1;
    forgetTables(); // someone else may have written while we waited
    try {
      return fn();
    } finally {
      forgetTables(); // our own writes, including any made straight to a sheet (setup)
      try { SpreadsheetApp.flush(); } finally {
        lockDepth = 0;
        // After the flush, so no one can cache the old rows again between our write and its save.
        var dirty = Object.keys(memo.dirty);
        memo.dirty = Object.create(null);
        try { dropLookupCache(dirty); } finally { lock.releaseLock(); }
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
      var values = sheet(name).getDataRange().getValues();
      var headers = (values[0] || []).map(function (h) { return String(h).trim(); });
      rows = !headers.some(Boolean) ? [] : values.slice(1)
        .filter(function (row) { return row.some(function (c) { return fromCell(c) !== ''; }); })
        .map(function (row) {
          var obj = {};
          headers.forEach(function (h, i) { if (h) obj[h] = fromCell(row[i]); });
          return obj;
        });
      memo.tables[name] = rows;
      if (lockDepth === 0 && isLookup(name)) {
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
    return withLock(function () {
      var sh = sheet(name);
      var headers = headersOf(sh);
      if (headers.length === 0) throw new Error('The "' + name + '" tab has no header row. Run setup() from the Apps Script editor.');
      var row = headers.map(function (h) { return toCell(obj[h]); });
      delete memo.tables[name]; // a write always drops this tab's cached read, also inside an outer lock
      lookupWritten(name);
      var range = sh.getRange(sh.getLastRow() + 1, 1, 1, headers.length);
      range.setNumberFormat('@');
      range.setValues([row]);
      return true;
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
    return withLock(function () {
      delete memo.tables[name]; // a write always drops this tab's cached read, also inside an outer lock
      lookupWritten(name);
      var sh = sheet(name);
      var headers = headersOf(sh);
      var keyCol = headers.indexOf(keyField);
      if (keyCol < 0) throw new Error('The "' + name + '" tab has no "' + keyField + '" column.');
      var rows = sh.getLastRow() - 1;
      if (rows <= 0) return false;
      var keys = sh.getRange(2, keyCol + 1, rows, 1).getValues();
      var where = (opts && opts.where) || null;
      var full = where ? sh.getRange(2, 1, rows, headers.length).getValues() : null;
      var also = function (i) {
        return !where || Object.keys(where).every(function (k) {
          var c = headers.indexOf(k);
          return c >= 0 && fromCell(full[i][c]).trim() === String(where[k] == null ? '' : where[k]).trim();
        });
      };
      var matched = false;
      for (var i = 0; i < keys.length; i++) {
        if (fromCell(keys[i][0]).trim() === target && also(i)) { // both sides trimmed, like Stats.series
          var row = i + 2;
          Object.keys(patch).forEach(function (k) {
            var c = headers.indexOf(k);
            if (c >= 0 && k !== keyField) sh.getRange(row, c + 1).setNumberFormat('@').setValue(toCell(patch[k]));
          });
          matched = true;
          if (!all) return true;
        }
      }
      return matched;
    });
  }

  /** Typed settings from the Config tab, cached for 5 minutes. */
  function config() {
    var cache = CacheService.getScriptCache();
    var hit = cache.get(CONFIG_CACHE_KEY);
    if (hit) return JSON.parse(hit);
    var parsed = Schema.parseConfig(readTable('Config'));
    cache.put(CONFIG_CACHE_KEY, JSON.stringify(parsed), CONFIG_CACHE_SECONDS);
    return parsed;
  }

  /** Drops the cached Config and lookup tabs (setup and settings saves call it). */
  function clearConfigCache() {
    CacheService.getScriptCache().remove(CONFIG_CACHE_KEY);
    delete memo.tables.Config; // the next config() reads the tab again
    LOOKUP_TABS.forEach(lookupWritten); // dropped again after the lock's flush, when called under it
    dropLookupCache(LOOKUP_TABS);
  }

  return {
    open: open,
    sheet: sheet,
    headersOf: headersOf,
    toCell: toCell,
    fromCell: fromCell,
    withLock: withLock,
    readTable: readTable,
    append: append,
    update: update,
    config: config,
    clearConfigCache: clearConfigCache,
    forgetAll: forgetAll
  };
})();
