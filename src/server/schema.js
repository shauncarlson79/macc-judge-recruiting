/**
 * One-time (and safe-to-repeat) tracker setup. The Owner runs setup() from the Apps Script editor
 * (see docs/deploy.md). AI tools never run it.
 *
 * For every table in Schema.TABLES it:
 *   - creates the tab if it is missing and writes the header row,
 *   - adds any missing columns at the end (never deletes, renames, or reorders),
 *   - freezes the header row and formats the columns as plain text,
 *   - fills starter values only into tabs that have no data rows yet.
 * Returns counts only; it never returns or logs sheet data.
 *
 * Apps Script lets a browser call any top-level function whose name doesn't end in "_", so setup() refuses to run
 * unless the Owner has just added the one-time ALLOW_SETUP = yes Script Property. It deletes the flag when done.
 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('ALLOW_SETUP') !== 'yes') {
    throw new Error('setup() is locked. In Project Settings > Script Properties, add ALLOW_SETUP = yes, then run setup again.');
  }
  try {
    return runSetup_();
  } finally {
    props.deleteProperty('ALLOW_SETUP');
  }
}

function runSetup_() {
  return Db.withLock(function () {
    var ss = Db.open();
    var summary = { tabsCreated: [], columnsAdded: [], tabsSeeded: [], tabsChecked: 0 };
    Schema.ORDER.forEach(function (name) {
      var result = ensureTable_(ss, name, Schema.headersFor(name));
      summary.tabsChecked++;
      if (result.created) summary.tabsCreated.push(name);
      result.added.forEach(function (col) { summary.columnsAdded.push(name + '.' + col); });
      if (seedIfEmpty_(result.sheet, name)) summary.tabsSeeded.push(name);
    });
    Db.clearConfigCache();
    return summary;
  });
}

function ensureTable_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  var created = false;
  if (!sh) {
    sh = ss.insertSheet(name);
    created = true;
  }
  var raw = Db.headersOf(sh);
  var existing = raw.filter(function (h) { return h !== ''; });
  var added = [];
  if (existing.length === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (!created) added = headers.slice();
  } else {
    var nextCol = raw.length + 1; // after every used column, including blank-headed ones, so nothing is overwritten
    headers.forEach(function (h) {
      if (existing.indexOf(h) < 0) {
        sh.getRange(1, nextCol++).setValue(h);
        added.push(h);
      }
    });
  }
  var cols = Math.max(sh.getLastColumn(), headers.length);
  sh.getRange(1, 1, sh.getMaxRows(), cols).setNumberFormat('@');
  sh.setFrozenRows(1);
  return { sheet: sh, created: created, added: added };
}

function seedIfEmpty_(sh, name) {
  var seeds = Schema.SEEDS[name];
  if (!seeds || seeds.length === 0 || sh.getLastRow() > 1) return false;
  var headers = Db.headersOf(sh);
  var rows = seeds.map(function (obj) {
    return headers.map(function (h) { return Db.toCell(obj[h]); });
  });
  sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  return true;
}
