/**
 * Roster import rules: reading people from a Google Sheet an admin points the hub at, before anything is written.
 * Pure: works on the sheet's cell values and the Roster and Families rows already read. Runs in Apps Script
 * (global `RosterImport`) and Node (require).
 *
 * Row 1 names the columns. They may come in any order and other columns are ignored; the names are matched loosely
 * ("First Name", "first", "first_name"). Each row is checked with the same rules as "Add a person"
 * (src/shared/roster.js). People already on the roster (same email, or same first and last name in the same family)
 * and rows listed twice are skipped and named in the answer, never changed. Families are matched by name, ignoring
 * case; a family name the roster doesn't have yet is added once.
 */
var RosterImport = (function () {
  'use strict';

  // Loaded lazily: in Apps Script this file loads before roster.js (files load in name order).
  function R() { return typeof Roster !== 'undefined' ? Roster : require('./roster.js'); }
  function A() { return typeof Access !== 'undefined' ? Access : require('./access.js'); }

  /** The template's columns, in the order of the club's own roster sheet (Owner, Dec 20 2026). */
  var HEADERS = ['Last Name', 'First Name', 'Role', 'Email', 'Phone', 'Family Name'];
  var MAX_ROWS = 300;
  // How far down a sheet is read. Blank rows between families are fine; a sheet that goes on past this is refused,
  // never cut short, so nobody below the cut is left out without a word.
  var MAX_SHEET_ROWS = 2000;
  // Header names each field accepts, compared with letters only, lowercase ("E-mail address" -> "emailaddress").
  var ALIASES = {
    last_name: ['lastname', 'last', 'surname'],
    first_name: ['firstname', 'first', 'givenname'],
    role: ['role', 'type'],
    email: ['email', 'emailaddress'],
    phone: ['phone', 'phonenumber', 'cell', 'cellphone', 'mobile'],
    family: ['familyname', 'family', 'familylastname']
  };
  var REQUIRED = { first_name: 'First Name', last_name: 'Last Name', role: 'Role' };

  function text(v) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function key(v) { return text(v).toLowerCase(); }
  function headerKey(v) { return text(v).toLowerCase().replace(/[^a-z]/g, ''); }
  function fail(message) { return { ok: false, message: message }; }

  /** Column index of each field from the header row; -1 when the sheet has no such column. The first match wins. */
  function columns(header) {
    var cols = {};
    Object.keys(ALIASES).forEach(function (f) { cols[f] = -1; });
    (header || []).forEach(function (h, i) {
      var k = headerKey(h);
      Object.keys(ALIASES).forEach(function (f) { if (cols[f] < 0 && ALIASES[f].indexOf(k) >= 0) cols[f] = i; });
    });
    return cols;
  }

  /** "student", "Students", " PARENT " -> the roster's role word; anything else is passed on to be refused. */
  function roleOf(v) {
    var k = key(v);
    if (/s$/.test(k) && R().ROLES.indexOf(k.slice(0, -1)) >= 0) k = k.slice(0, -1);
    return k;
  }

  // The roster form's wording, adjusted for a sheet.
  function sheetMessage(m) {
    if (/Pick their family/.test(m)) return 'Add a Family Name (only admins may be left without one).';
    if (/Pick a role/.test(m)) return 'Role must be student, parent, or admin.';
    if (/Pick a family from the list/.test(m)) return 'That family can\u2019t be used. Check the Family Name.';
    return m;
  }

  /**
   * Plans an import from a sheet's values (values[0] is the header row) against the current roster.
   * Returns { ok: false, message } when the sheet itself can't be used, or { ok: true, rows, add, skipped, problems,
   * newFamilies } where:
   *   add: [{ row, value, family, newFamily }]  value is ready for the Roster tab except id and family_id;
   *        family is the family's name ('' for an admin with none); newFamily says it will be added.
   *   skipped: [{ row, name, reason }]  already on the roster, or listed twice in the sheet.
   *   problems: [{ row, name, message }]  rows that need fixing.
   *   newFamilies: [name]  families to add, in sheet order.
   * row is the sheet's row number (the header is row 1).
   */
  function plan(values, roster, families, meId) {
    if (!Array.isArray(values) || !values.length || !Array.isArray(values[0])) return fail('That sheet is empty. Row 1 needs the column names.');
    var cols = columns(values[0]);
    var missing = Object.keys(REQUIRED).filter(function (f) { return cols[f] < 0; }).map(function (f) { return REQUIRED[f]; });
    if (missing.length) {
      return fail('Row 1 of the sheet\u2019s first tab needs a column named ' + missing.join(', ') + '. The columns are: ' + HEADERS.join(', ') + '.');
    }
    var cell = function (line, f) { return cols[f] < 0 ? '' : text(line[cols[f]]); };
    var lines = [];
    for (var i = 1; i < values.length; i++) {
      var line = Array.isArray(values[i]) ? values[i] : [];
      // Only the import's own columns decide whether a row holds a person (a checkbox in another column reads FALSE).
      if (Object.keys(cols).some(function (f) { return cols[f] >= 0 && text(line[cols[f]]) !== ''; })) lines.push({ row: i + 1, line: line });
    }
    if (!lines.length) return fail('The sheet has column names but no people yet. Add one row per person under row 1.');
    if (lines.length > MAX_ROWS) return fail('The sheet has ' + lines.length + ' people. Import up to ' + MAX_ROWS + ' at a time.');

    var people = (roster || []).filter(function (r) { return text(r.id); });
    var activeFams = (families || []).filter(function (f) { return text(f.id) && A().isActive(f); });
    var famByName = Object.create(null); // no inherited keys, so a family named "constructor" is just a name
    activeFams.forEach(function (f) { if (!famByName[key(f.name)]) famByName[key(f.name)] = text(f.id); });
    // Families this import adds get a stand-in id so the roster rules can check them like any other family.
    var newFams = [], checkFams = activeFams.slice();
    var seenEmail = Object.create(null), seenName = Object.create(null);
    var added = []; // rows accepted so far, so two rows can't take the same email
    var out = { ok: true, rows: lines.length, add: [], skipped: [], problems: [], newFamilies: newFams };

    lines.forEach(function (l) {
      var first = cell(l.line, 'first_name'), last = cell(l.line, 'last_name');
      var name = (first + ' ' + last).trim() || '(no name)';
      var famName = cell(l.line, 'family');
      var famId = '';
      var isNew = false;
      if (famName) {
        famId = famByName[key(famName)] || '';
        if (!famId) {
          famId = 'new:' + key(famName);
          isNew = true;
          if (!newFams.some(function (n) { return key(n) === key(famName); })) {
            newFams.push(famName);
            checkFams.push({ id: famId, name: famName, active: 'TRUE' });
          }
        }
      }
      var email = A().normalizeEmail(cell(l.line, 'email'));
      var nameKey = key(first) + '|' + key(last) + '|' + famId;

      // Already on the roster: the same email, or the same first and last name in the same family.
      var onRoster = (email && people.filter(function (p) { return A().normalizeEmail(p.email) === email; })[0]) ||
        (first && last && famId && people.filter(function (p) {
          return key(p.first_name) === key(first) && key(p.last_name) === key(last) && text(p.family_id) === famId;
        })[0]);
      if (onRoster) {
        var how = email && A().normalizeEmail(onRoster.email) === email ? 'same email' : 'same name and family';
        out.skipped.push({ row: l.row, name: name, reason: (A().isActive(onRoster) ? 'Already on the roster (' : 'On the roster as inactive (') + how + ')' });
        return;
      }
      var twice = (email && seenEmail[email]) || (first && last && seenName[nameKey]);
      if (twice) {
        out.skipped.push({ row: l.row, name: name, reason: 'Listed twice in the sheet (same as row ' + twice + ')' });
        return;
      }

      var checked = R().validatePerson({
        id: '', first_name: first, last_name: last, phone: cell(l.line, 'phone'), email: cell(l.line, 'email'),
        role: roleOf(cell(l.line, 'role')), family_id: famId, active: true
      }, people.concat(added), checkFams, meId);
      if (!checked.ok) {
        out.problems.push({ row: l.row, name: name, message: sheetMessage(checked.message) });
        return;
      }
      if (email) seenEmail[email] = l.row;
      if (first && last) seenName[nameKey] = l.row;
      var v = checked.value;
      added.push({ id: 'row-' + l.row, email: v.email, active: 'TRUE' });
      delete v.family_id; // the server fills the real id
      // A family's name as the roster has it, or as its first row in the sheet spells it.
      var shown = !famName ? '' : isNew ? newFams.filter(function (n) { return key(n) === key(famName); })[0] : nameOf(activeFams, famId);
      out.add.push({ row: l.row, value: v, family: shown, newFamily: isNew, familyKey: famId });
    });
    // A new family only counts if someone in it is being added.
    out.newFamilies = newFams.filter(function (n) {
      return out.add.some(function (a) { return a.newFamily && key(a.family) === key(n); });
    });
    return out;
  }

  /**
   * Text that changes whenever anything to be added changes (a name, role, email, phone, family, or row), so Add can
   * insist on exactly the list the admin saw. The server hashes it.
   */
  function fingerprint(p) {
    return JSON.stringify((p.add || []).map(function (a) {
      var v = a.value;
      return [a.row, v.first_name, v.last_name, v.role, v.email, v.phone, a.family, a.newFamily ? 1 : 0, a.familyKey];
    }));
  }

  function nameOf(fams, id) {
    var f = fams.filter(function (x) { return text(x.id) === id; })[0];
    return f ? text(f.name) : '';
  }

  /**
   * The Sheet id from a link an admin pasted (https on docs.google.com, the /spreadsheets/d/<id> form), or ''.
   * A bare id is not accepted, so a typo can't open some other file.
   */
  function sheetIdFrom(link) {
    var s = typeof link === 'string' ? link.trim() : '';
    if (s.length > 500) return '';
    var m = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:[\/?#]|$)/.exec(s);
    return m ? m[1] : '';
  }

  return { HEADERS: HEADERS, MAX_ROWS: MAX_ROWS, MAX_SHEET_ROWS: MAX_SHEET_ROWS, columns: columns, plan: plan, fingerprint: fingerprint, sheetIdFrom: sheetIdFrom };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = RosterImport;
}
