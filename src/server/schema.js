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
 */
function setup() {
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
  var existing = Db.headersOf(sh).filter(function (h) { return h !== ''; });
  var added = [];
  if (existing.length === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (!created) added = headers.slice();
  } else {
    headers.forEach(function (h) {
      if (existing.indexOf(h) < 0) {
        sh.getRange(1, existing.length + added.length + 1).setValue(h);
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
