/**
 * Organization tracker rules: churches, businesses, schools, and groups the club contacts about judging.
 * Pure: works on rows already read from the sheet. Runs in Apps Script (global `Orgs`) and Node (require).
 *
 * Everyone signed in sees every organization, its status, and who it's claimed for, so no place is asked twice.
 * Claims are always for an active student; anyone in that student's family (and admins) may change it. Notes are shown
 * only to them and are cleared when the organization passes to another family. Each family sees only the contacts its
 * own members logged; admins see all (Owner's choice: history stays private per family).
 */
var Orgs = (function () {
  'use strict';

  var A = typeof Access !== 'undefined' ? Access : require('./access.js');
  var MAX = { name: 100, public_contact: 200, notes: 500 };
  /** Fixed for now (Owner's choice); 'open' is set only by releasing a claim. */
  var STATUSES = [
    { id: 'open', label: 'Open' }, { id: 'claimed', label: 'Claimed' }, { id: 'contacted', label: 'Contacted' },
    { id: 'sharing', label: 'Will share' }, { id: 'declined', label: 'Declined' }
  ];
  var PICKABLE = ['claimed', 'contacted', 'sharing', 'declined'];
  // Words that don't tell two organizations apart ("First Lutheran Church" = "first lutheran").
  var FILLER = ['the', 'a', 'an', 'of', 'and', 'church', 'inc', 'llc', 'co', 'company', 'corp', 'corporation'];

  function text(v) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function fail(message) { return { ok: false, message: message }; }

  /** A comparison key for duplicate names: lowercase, letters and digits only, filler words dropped. */
  function nameKey(name) {
    var words = text(name).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9À-ɏ ]/g, ' ').split(' ')
      .filter(function (w) { return w; });
    var kept = words.filter(function (w) { return FILLER.indexOf(w) < 0; });
    return (kept.length ? kept : words).join(' ');
  }

  /** The organization already on the list with the same name key, or null. */
  function findDuplicate(name, orgs) {
    var key = nameKey(name);
    if (!key) return null;
    return (orgs || []).filter(function (o) { return o && o.id && nameKey(o.name) === key; })[0] || null;
  }

  function activeById(rows, id) {
    if (typeof id !== 'string' || !id.trim()) return null;
    return (rows || []).filter(function (r) { return A.isActive(r) && String(r.id).trim() === id.trim(); })[0] || null;
  }

  /** Checks a new organization: { name, category_id, public_contact, notes }. */
  function validateNew(entry, categories) {
    var e = entry && typeof entry === 'object' ? entry : {};
    var name = text(e.name);
    if (name.length < 2) return fail('Please enter the organization’s name.');
    if (name.length > MAX.name) return fail('Names can be up to 100 characters.');
    var cat = activeById(categories, e.category_id);
    if (!cat) return fail('Pick a category.');
    var contact = text(e.public_contact);
    if (contact.length > MAX.public_contact) return fail('Keep the public contact to 200 characters.');
    var notes = text(e.notes);
    if (notes.length > MAX.notes) return fail('Notes can be up to 500 characters.');
    return { ok: true, value: { name: name, category_id: String(cat.id).trim(), public_contact: contact, notes: notes } };
  }

  /** Checks a status change: one of the statuses a person may pick. */
  function validateStatus(statusId) {
    return PICKABLE.indexOf(statusId) >= 0 ? { ok: true, value: statusId } : fail('Pick where things stand.');
  }

  function validateNotes(notes) {
    var n = text(notes);
    return n.length > MAX.notes ? fail('Notes can be up to 500 characters.') : { ok: true, value: n };
  }

  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  function rowById(roster, id) {
    var want = trimmed(id);
    return want ? (roster || []).filter(function (r) { return trimmed(r.id) === want; })[0] || null : null;
  }

  function isStudentRow(r) { return Boolean(r && A.isValidMember(r) && trimmed(r.is_student).toUpperCase() === 'TRUE'); }

  /** Claims go only to an active student this member may act for (a parent's own "Me" can't hold a claim). */
  function canClaimFor(me, roster, studentId) {
    return typeof studentId === 'string' && isStudentRow(rowById(roster, studentId)) && A.canActFor(me, roster, studentId.trim());
  }

  /** Same person, or both on the same family (by family_id). */
  function sameFamily(me, other) {
    if (!me || !other) return false;
    if (trimmed(me.id) === trimmed(other.id)) return true;
    var fam = trimmed(me.family_id);
    return Boolean(fam) && fam === trimmed(other.family_id);
  }

  /** May this signed-in member change the organization? Only once it's claimed: admins, or anyone in the student's family. */
  function canEdit(me, roster, org) {
    if (!A.isValidMember(me) || !org) return false;
    var claimed = trimmed(org.claimed_by_id);
    if (!claimed) return false;
    return me.role === 'admin' || sameFamily(me, rowById(roster, claimed));
  }

  /** The stored status, trimmed, if it's a known one; otherwise what the claim implies. */
  function statusOf(org) {
    var s = trimmed(org && org.status_id);
    if (STATUSES.some(function (x) { return x.id === s; })) return s;
    return trimmed(org && org.claimed_by_id) ? 'claimed' : 'open';
  }

  function personName(roster, id) {
    var p = (roster || []).filter(function (r) { return String(r.id).trim() === String(id || '').trim(); })[0];
    return p ? text(p.first_name) + ' ' + text(p.last_initial) + '.' : '';
  }

  /**
   * The list every member sees. Notes and contacts are included only for organizations the member may edit.
   * contacts: all OrgContacts rows. Sorted by name.
   */
  function list(orgs, contacts, me, roster) {
    var byOrg = Object.create(null);
    var admin = Boolean(me && A.isValidMember(me) && me.role === 'admin');
    (contacts || []).forEach(function (c) {
      if (!c || !c.org_id) return;
      // Each family sees the contacts its own members logged; admins see all.
      if (!admin && !sameFamily(me, rowById(roster, c.entered_by_id))) return;
      var k = trimmed(c.org_id);
      (byOrg[k] = byOrg[k] || []).push({
        method_id: trimmed(c.method_id), contact_date: trimmed(c.contact_date), outcome: text(c.outcome), at: trimmed(c.created_at)
      });
    });
    var newestFirst = function (a, b) {
      var x = b.contact_date + ' ' + b.at, y = a.contact_date + ' ' + a.at;
      return x < y ? -1 : x > y ? 1 : 0;
    };
    return (orgs || []).filter(function (o) { return o && o.id && text(o.name); }).map(function (o) {
      var id = String(o.id).trim();
      var claimed = String(o.claimed_by_id || '').trim();
      var mine = canEdit(me, roster, o);
      var status = statusOf(o);
      var view = {
        id: id, name: text(o.name), category_id: String(o.category_id || '').trim(), public_contact: text(o.public_contact),
        status_id: status, claimed_by_id: claimed, claimed_for: claimed ? personName(roster, claimed) : '', can_edit: mine
      };
      if (mine || admin) { // admins also see history on organizations that are open again
        view.notes = text(o.notes);
        view.contacts = (byOrg[id] || []).sort(newestFirst).map(function (c) {
          return { method_id: c.method_id, contact_date: c.contact_date, outcome: c.outcome };
        });
      }
      return view;
    }).sort(function (a, b) {
      var x = a.name.toLowerCase(), y = b.name.toLowerCase();
      return x < y ? -1 : x > y ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  }

  return {
    STATUSES: STATUSES,
    nameKey: nameKey,
    findDuplicate: findDuplicate,
    validateNew: validateNew,
    validateStatus: validateStatus,
    validateNotes: validateNotes,
    canEdit: canEdit,
    canClaimFor: canClaimFor,
    isStudentRow: isStudentRow,
    sameFamily: sameFamily,
    rowById: rowById,
    statusOf: statusOf,
    list: list
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Orgs;
}
