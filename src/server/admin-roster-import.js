/**
 * Roster import (admins only): add many people at once from a Google Sheet (rules in src/shared/roster-import.js).
 * Every call checks the session and the admin role here on the server.
 *
 * - rosterImportCheck: reads the sheet and says who would be added, skipped, or needs fixing. Writes nothing.
 * - rosterImportAdd: reads the sheet again and adds the people, under the lock, checked again against the current
 *   roster. The browser sends only the link and the check code it was shown (a hash of exactly who would be added);
 *   if the sheet or roster changed anything in that list, nothing is added and the admin is asked to check again.
 *   One AuditLog row, with counts only.
 * - rosterTemplate: makes a blank sheet with the import's columns in the hub's own Google account and shares it
 *   (editor) with the signed-in admin, so importing from it needs no extra sharing.
 *
 * The sheet is read with SpreadsheetApp only (no other service, no network call). Nothing here sends row data
 * anywhere but back to the admin's own screen.
 *
 * Browser-callable: rosterImportCheck, rosterImportAdd, rosterTemplate (pinned by test/schema.test.js).
 */
var RosterImportApi = (function () {
  'use strict';

  function refuse(message) { return { ok: false, message: message }; }

  function gate(token) {
    var s = Auth.session(token);
    if (!s) return { error: { ok: false, signedIn: false } };
    if (s.me.role !== 'admin') return { error: refuse('Only an admin can manage the roster.') };
    return { s: s };
  }

  /** The Google account the hub runs as, when Apps Script will say (it may not without extra permission). */
  function hubAccount() {
    try { return typeof Session !== 'undefined' ? String(Session.getEffectiveUser().getEmail() || '') : ''; } catch (e) { return ''; }
  }

  function cantOpen() {
    var who = hubAccount();
    return refuse('The hub can\u2019t open that sheet. If you made it yourself, share it (Viewer is enough) with ' +
      (who ? who : 'the Google account that runs the hub (the one that owns the club\u2019s tracker sheet)') + ', then try again.');
  }

  /** The first tab's values and the file's name, or { error }. */
  function readSheet(link) {
    var id = RosterImport.sheetIdFrom(link);
    if (!id) return { error: refuse('Paste the sheet\u2019s full link from your browser\u2019s address bar (it starts with https://docs.google.com/).') };
    var ss;
    try { ss = SpreadsheetApp.openById(id); } catch (e) { return { error: cantOpen() }; }
    try {
      var tab = ss.getSheets()[0];
      var rows = tab.getLastRow();
      if (rows > RosterImport.MAX_SHEET_ROWS) {
        return { error: refuse('That sheet goes down to row ' + rows + '. Keep the people in the first ' + RosterImport.MAX_SHEET_ROWS +
          ' rows (and up to ' + RosterImport.MAX_ROWS + ' people), or split it into two sheets.') };
      }
      var cols = tab.getLastColumn();
      if (cols > RosterImport.MAX_SHEET_COLS) {
        return { error: refuse('That sheet has ' + cols + ' columns. Keep it to ' + RosterImport.MAX_SHEET_COLS +
          ' or fewer (only Last Name, First Name, Role, Email, Phone, and Family Name are used), or copy those columns to a new sheet.') };
      }
      var values = rows && cols ? tab.getRange(1, 1, rows, cols).getValues() : [];
      return { values: values, name: String(ss.getName() || '') };
    } catch (e) {
      return { error: cantOpen() };
    }
  }

  /** The answer the import screen shows: names, roles, and contact details, for the admin only. */
  /** A short hash of exactly what would be added, sent back unchanged by the Add button. */
  function checkCode(p) { return Auth.sha256Hex(RosterImport.fingerprint(p)); }

  function preview(p, name) {
    return {
      ok: true, sheetName: name, rows: p.rows, check: checkCode(p),
      add: p.add.map(function (a) {
        return { row: a.row, first_name: a.value.first_name, last_name: a.value.last_name, role: a.value.role, email: a.value.email,
          phone: a.value.phone, family: a.family, newFamily: a.newFamily };
      }),
      skipped: p.skipped, problems: p.problems, newFamilies: p.newFamilies
    };
  }

  function rosterImportCheck(token, link) {
    var g = gate(token);
    if (g.error) return g.error;
    var sheet = readSheet(link);
    if (sheet.error) return sheet.error;
    var p = RosterImport.plan(sheet.values, Db.readTable('Roster'), Db.readTable('Families'), String(g.s.me.id).trim());
    return p.ok ? preview(p, sheet.name) : p;
  }

  function rosterImportAdd(token, link, expected) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = String(g.s.me.id).trim();
    var sheet = readSheet(link); // read before taking the lock, so a slow sheet never holds up other people's saves
    if (sheet.error) return sheet.error;
    var done = Db.withLock(function () {
      // Checked again under the lock, as rosterSave does (src/server/admin.js).
      var roster = Db.readTable('Roster');
      var meRow = roster.filter(function (r) { return String(r.id).trim() === meId; })[0];
      if (!meRow || !Access.isValidMember(meRow)) return { ok: false, signedIn: false };
      if (meRow.role !== 'admin') return refuse('Only an admin can manage the roster.');
      var myHash = Auth.sha256Hex(token);
      var live = Db.readTable('Sessions').some(function (r) { return r.token_hash === myHash && Date.parse(r.expires_at) > authNow_(); });
      if (!live) return { ok: false, signedIn: false };
      var p = RosterImport.plan(sheet.values, roster, Db.readTable('Families'), meId);
      if (!p.ok) return p;
      if (!p.add.length) return refuse('Nobody new to add.');
      // The exact list the admin saw: any change to a row to be added (a role, an email, a person swapped) since
      // Check, in the sheet or on the roster, means checking again.
      if (typeof expected !== 'string' || expected !== checkCode(p)) {
        return refuse('The sheet or the roster changed since you checked it. Please press Check the sheet again.');
      }
      // One write for all new families and one for all new people, so a big import is quick and can't stop halfway
      // through a list of single-row writes.
      var famIds = Object.create(null), famRows = [];
      p.add.forEach(function (a) {
        if (!a.newFamily || famIds[a.familyKey]) return;
        famIds[a.familyKey] = 'fam-' + Utilities.getUuid();
        famRows.push({ id: famIds[a.familyKey], name: a.family, active: 'TRUE' });
      });
      var people = p.add.map(function (a) {
        var v = a.value;
        v.id = 'r-' + Utilities.getUuid();
        v.family_id = a.newFamily ? famIds[a.familyKey] : (a.familyKey || '');
        return v;
      });
      if (famRows.length) Db.appendRows('Families', famRows);
      Db.appendRows('Roster', people);
      var fams = Object.keys(famIds).length;
      var summary = 'Imported ' + p.add.length + (p.add.length === 1 ? ' person' : ' people') +
        (fams ? ', ' + fams + ' new famil' + (fams === 1 ? 'y' : 'ies') : '') +
        (p.skipped.length ? '; skipped ' + p.skipped.length : '') + (p.problems.length ? '; ' + p.problems.length + ' to fix' : '');
      Db.append('AuditLog', { at: new Date(authNow_()).toISOString(), actor_id: meId, action: 'roster_import', table: 'Roster', row_id: '', summary: summary });
      return { ok: true, added: p.add.length, newFamilies: fams, skipped: p.skipped, problems: p.problems };
    });
    if (!done.ok) return done;
    var out = AdminApi.rosterData(token);
    if (!out.ok) return out;
    out.imported = { added: done.added, newFamilies: done.newFamilies, skipped: done.skipped, problems: done.problems };
    return out;
  }

  function rosterTemplate(token) {
    var g = gate(token);
    if (g.error) return g.error;
    var email = Access.normalizeEmail(g.s.me.email);
    if (!email) return refuse('Your roster entry has no email to share the template with.');
    var cfg = Db.config();
    var club = String((cfg && cfg.values && cfg.values.club_short_name) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40);
    var ss = SpreadsheetApp.create((club ? club + ' ' : '') + 'roster import');
    var tab = ss.getSheets()[0];
    var h = RosterImport.HEADERS;
    tab.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    tab.setFrozenRows(1);
    // Phone and email kept as typed (a leading 0 or + stays); Role picked from a list.
    tab.getRange(2, 1, RosterImport.MAX_ROWS, h.length).setNumberFormat('@');
    var roleCol = h.indexOf('Role') + 1;
    tab.getRange(2, roleCol, RosterImport.MAX_ROWS, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(Roster.ROLES, true).setAllowInvalid(true).build());
    tab.getRange(1, roleCol).setNote('student, parent, or admin');
    tab.getRange(1, h.indexOf('Email') + 1).setNote('Needed for parents and admins to sign in. Optional for students.');
    tab.getRange(1, h.indexOf('Family Name') + 1).setNote('The same on every row of one family. Admins may leave it blank.');
    try {
      ss.addEditor(email);
    } catch (e) {
      return refuse('The template was made, but Google wouldn\u2019t share it with ' + email + ' (it may not be a Google account). Use How to set up your own sheet instead.');
    }
    Db.append('AuditLog', { at: new Date(authNow_()).toISOString(), actor_id: String(g.s.me.id).trim(), action: 'roster_template', table: '', row_id: '', summary: 'Made a roster import template' });
    return { ok: true, url: ss.getUrl(), sharedWith: email };
  }

  return { rosterImportCheck: rosterImportCheck, rosterImportAdd: rosterImportAdd, rosterTemplate: rosterTemplate };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function rosterImportCheck(token, link) { return publicCall_(function () { return RosterImportApi.rosterImportCheck(token, link); }); }
function rosterImportAdd(token, link, expected) { return publicCall_(function () { return RosterImportApi.rosterImportAdd(token, link, expected); }); }
function rosterTemplate(token) { return publicCall_(function () { return RosterImportApi.rosterTemplate(token); }); }
