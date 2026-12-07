/**
 * Roster admin rules: checking a person an admin adds or edits, before anything is written to the Roster tab.
 * Pure: works on rows already read from the sheet. Runs in Apps Script (global `Roster`) and Node (require).
 *
 * People are never deleted, only made inactive, so invite credit history stays intact. An admin can't make
 * themselves inactive or change their own role, and the last active admin can't be removed, so nobody is locked out.
 */
var Roster = (function () {
  'use strict';

  var A = typeof Access !== 'undefined' ? Access : require('./access.js');
  var ROLES = ['admin', 'parent', 'student'];
  var MAX = { first_name: 40, last_name: 40, phone: 30, family: 60 };

  /** Trimmed text with control characters removed and inner spaces collapsed. */
  function text(v) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function fail(message) { return { ok: false, message: message }; }

  function isOn(v) { return v === true || String(v).trim().toUpperCase() === 'TRUE'; }

  /** An active admin who can actually sign in (has a valid email). */
  function isAdmin(row) { return Boolean(A.isValidMember(row) && row.role === 'admin' && A.normalizeEmail(row.email)); }

  /**
   * Checks a person from the roster form. input: { id, first_name, last_name, phone, email, role, family_id,
   * new_family, active }. last_initial is filled from last_name (the fallback name for rows saved before full last names were kept).
   * phone is optional, and like email it is seen only on the admin roster screens. id is '' for a new person. meId is the signed-in admin's roster id.
   * Returns { ok: true, value, newFamily } (newFamily is a cleaned name or '') or { ok: false, message }.
   */
  function validatePerson(input, roster, families, meId) {
    var e = input && typeof input === 'object' ? input : {};
    var rows = roster || [];
    var me = typeof meId === 'string' ? meId.trim() : ''; // ids typed into the sheet may carry stray spaces
    var id = typeof e.id === 'string' ? e.id.trim() : '';
    var existing = null;
    if (id) {
      existing = rows.filter(function (r) { return String(r.id).trim() === id; })[0];
      if (!existing) return fail('That person wasn’t found. Please reload the roster.');
    }
    var first = text(e.first_name);
    if (!first) return fail('Please enter a first name.');
    if (first.length > MAX.first_name) return fail('First names can be up to 40 letters.');
    var last = text(e.last_name);
    if (!last) return fail('Please enter a last name.');
    if (last.length > MAX.last_name) return fail('Last names can be up to 40 letters.');
    var initial = last.charAt(0).toUpperCase();
    if (!/^[A-ZÀ-ɏ]$/i.test(initial)) return fail('Last names start with a letter.');
    // Same rule as an invite's phone (src/shared/invites.js): optional, digits and common punctuation, 7 to 15 digits.
    var phone = text(e.phone);
    var phoneDigits = phone.replace(/[^0-9]/g, '');
    if (phone && (phone.length > MAX.phone || !/^[0-9 ()+.\-]+$/.test(phone) || phoneDigits.length < 7 || phoneDigits.length > 15)) {
      return fail('That phone number doesn’t look right. You can leave it blank.');
    }
    var role = typeof e.role === 'string' ? e.role : '';
    if (ROLES.indexOf(role) < 0) return fail('Pick a role: admin, parent, or student.');
    // Left out on an edit, active keeps its stored value, so a save never reactivates someone by accident.
    var active = e.active === undefined ? (existing ? A.isActive(existing) : true) : isOn(e.active);

    var emailText = text(e.email);
    var email = emailText ? A.normalizeEmail(emailText) : '';
    if (emailText && !email) return fail('That email doesn’t look right.');
    if (!email && role !== 'student') return fail('Parents and admins need an email to sign in.');
    if (email && active) {
      var taken = rows.some(function (r) {
        return String(r.id).trim() !== id && A.isActive(r) && A.normalizeEmail(r.email) === email;
      });
      if (taken) return fail('Someone active on the roster already uses that email.');
    }

    var familyId = '', newFamily = '';
    var wantNew = text(e.new_family);
    if (wantNew) {
      if (wantNew.length > MAX.family) return fail('Family names can be up to 60 letters.');
      var clash = (families || []).some(function (f) { return A.isActive(f) && text(f.name).toLowerCase() === wantNew.toLowerCase(); });
      if (clash) return fail('That family is already on the roster. Pick it from the list.');
      newFamily = wantNew;
    } else if (typeof e.family_id === 'string' && e.family_id.trim()) {
      var wantId = e.family_id.trim();
      // Keeping a person's current family is fine even if that family was retired, so they can still be edited.
      var keeping = existing && String(existing.family_id || '').trim() === wantId;
      var fam = (families || []).filter(function (f) { return String(f.id).trim() === wantId && (keeping || A.isActive(f)); })[0];
      if (!fam) return fail('Pick a family from the list.');
      familyId = wantId;
    }
    if (!familyId && !newFamily && role !== 'admin') return fail('Pick their family, or add a new one.');

    if (existing && me && id === me) {
      if (!active) return fail('You can’t make yourself inactive.');
      if (role !== existing.role) return fail('You can’t change your own role.');
    }
    if (existing && isAdmin(existing) && (!active || role !== 'admin')) {
      var others = rows.filter(function (r) { return isAdmin(r) && String(r.id).trim() !== id; });
      if (!others.length) return fail('The roster needs at least one active admin.');
    }

    return {
      ok: true,
      value: {
        first_name: first, last_name: last, last_initial: initial, phone: phone, email: email, role: role, family_id: familyId,
        is_student: role === 'student' ? 'TRUE' : 'FALSE', active: active ? 'TRUE' : 'FALSE'
      },
      newFamily: newFamily
    };
  }

  /** Field names that differ between a stored row and the checked value, for the audit log (never the values). */
  function changedFields(row, value) {
    return Object.keys(value).filter(function (k) { return String(row[k] == null ? '' : row[k]).trim() !== value[k]; });
  }

  return { ROLES: ROLES, validatePerson: validatePerson, changedFields: changedFields };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Roster;
}
