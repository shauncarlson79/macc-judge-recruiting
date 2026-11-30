/**
 * Invites: checking what a recruiter types, spotting people the club already invited, and the numbers and
 * "next step" on a student's hub. Pure: works on rows already read from the sheet.
 *
 * One Invites row is one ask. Follow-ups are Contacts rows and never add asks.
 */
var Invites = (function () {
  'use strict';

  var A = typeof Access !== 'undefined' ? Access : require('./access.js');
  var G = typeof Goals !== 'undefined' ? Goals : require('./goals.js');
  var MAX = { name: 60, notes: 500, outcome: 200 };
  var LOG_STAGES = ['asked', 'interested', 'said_yes'];
  var FOLLOW_UP_DAYS = 7;

  /** Trimmed text with control characters removed and inner spaces collapsed. */
  function text(v) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function digits(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

  function realDate(s) {
    if (typeof s !== 'string') return false;
    try { G.daysBetween(s, s); return true; } catch (e) { return false; }
  }

  /** Active lookup rows by id. */
  function index(rows) {
    var out = {};
    (rows || []).forEach(function (r) { if (r && r.id && A.isActive(r)) out[r.id] = r; });
    return out;
  }

  function fail(message) { return { ok: false, message: message }; }

  /**
   * Checks a new invite from the wizard. lookups: { judgeTypes, relationships, methods, statuses } (rows).
   * Returns { ok: true, value } or { ok: false, message }.
   */
  function validateNew(entry, lookups, today, recruitingStart) {
    var e = entry && typeof entry === 'object' ? entry : {};
    var first = text(e.first_name);
    var last = text(e.last_name);
    if (!first || !last) return fail('Please enter a first and last name.');
    if (first.length > MAX.name || last.length > MAX.name) return fail('Names can be up to 60 letters.');
    var emailText = text(e.email);
    var email = emailText ? A.normalizeEmail(emailText) : '';
    if (emailText && !email) return fail('That email doesn’t look right. You can leave it blank.');
    var phoneText = text(e.phone);
    if (phoneText && (!/^[0-9 ()+.\-]+$/.test(phoneText) || digits(phoneText).length < 7 || digits(phoneText).length > 15)) {
      return fail('That phone number doesn’t look right. You can leave it blank.');
    }
    var types = index(lookups.judgeTypes), rels = index(lookups.relationships);
    var methods = index(lookups.methods), statuses = index(lookups.statuses);
    if (!rels[e.relationship_id]) return fail('Pick how you know them.');
    if (!types[e.judge_type_id]) return fail('Pick a judge type.');
    if (!methods[e.method_id]) return fail('Pick how you asked.');
    var status = statuses[e.status_id];
    if (!status || LOG_STAGES.indexOf(status.stage) < 0) return fail('Pick where things stand.');
    var date = text(e.contact_date);
    if (!realDate(date)) return fail('Pick the date you asked.');
    if (date > today) return fail('The date can’t be in the future.');
    if (recruitingStart && date < recruitingStart) return fail('The date is before recruiting started.');
    var notes = text(e.notes);
    if (notes.length > MAX.notes) return fail('Notes can be up to 500 characters.');
    return {
      ok: true,
      value: {
        first_name: first, last_name: last, email: email, phone: phoneText,
        relationship_id: e.relationship_id, judge_type_id: e.judge_type_id, method_id: e.method_id,
        status_id: e.status_id, contact_date: date, notes: notes
      }
    };
  }

  /** Checks a follow-up (another call, text, visit): method, date, optional short outcome. */
  function validateFollowUp(entry, methods, today, recruitingStart) {
    var e = entry && typeof entry === 'object' ? entry : {};
    if (!index(methods)[e.method_id]) return fail('Pick how you followed up.');
    var date = text(e.contact_date);
    if (!realDate(date)) return fail('Pick the date.');
    if (date > today) return fail('The date can’t be in the future.');
    if (recruitingStart && date < recruitingStart) return fail('The date is before recruiting started.');
    var outcome = text(e.outcome);
    if (outcome.length > MAX.outcome) return fail('Keep the note to 200 characters.');
    return { ok: true, value: { method_id: e.method_id, contact_date: date, outcome: outcome } };
  }

  function nameKey(first, last) {
    return (text(first) + ' ' + text(last)).toLowerCase().replace(/[^a-zÀ-ɏ ]/g, '').replace(/\s+/g, ' ').trim();
  }

  function phoneKey(p) {
    var d = digits(p);
    return d.length >= 7 ? d.slice(-10) : '';
  }

  /**
   * The earliest club invite for the same person (same email, phone, or full name), or null.
   * Returns only the date it was logged, never who logged it.
   */
  function findDuplicate(value, invites) {
    var name = nameKey(value.first_name, value.last_name);
    var email = value.email ? A.normalizeEmail(value.email) : '';
    var phone = phoneKey(value.phone);
    var found = null;
    (invites || []).forEach(function (r) {
      var same = (name && nameKey(r.first_name, r.last_name) === name) ||
        (email && A.normalizeEmail(r.email) === email) || (phone && phoneKey(r.phone) === phone);
      var date = String(r.created_at || '').slice(0, 10);
      if (same && (!found || date < found.date)) found = { date: date };
    });
    return found;
  }

  /**
   * A student's hub: their invites with stage and last contact, counts, goals, and the next step.
   * invites: Invites rows credited to the student; contacts: all Contacts rows; statuses: Statuses rows.
   */
  function hub(invites, contacts, statuses, goals, today) {
    var stageOf = {};
    (statuses || []).forEach(function (s) { stageOf[s.id] = s.stage; });
    var lastContact = {};
    var contactCount = {};
    (contacts || []).forEach(function (c) {
      if (!c || !realDate(String(c.contact_date))) return;
      contactCount[c.invite_id] = (contactCount[c.invite_id] || 0) + 1;
      if (!lastContact[c.invite_id] || c.contact_date > lastContact[c.invite_id]) lastContact[c.invite_id] = c.contact_date;
    });
    var people = (invites || []).map(function (r) {
      return {
        id: r.id, first_name: r.first_name, last_name: r.last_name, email: r.email, phone: r.phone,
        relationship_id: r.relationship_id, judge_type_id: r.judge_type_id, status_id: r.status_id,
        stage: stageOf[r.status_id] || 'asked', notes: r.notes, logged: String(r.created_at || '').slice(0, 10),
        last_contact: lastContact[r.id] || '', contacts: contactCount[r.id] || 0
      };
    }).sort(function (a, b) { return a.last_contact < b.last_contact ? 1 : a.last_contact > b.last_contact ? -1 : 0; });
    var count = function (stages) { return people.filter(function (p) { return stages.indexOf(p.stage) >= 0; }).length; };
    var stale = people.filter(function (p) {
      return (p.stage === 'asked' || p.stage === 'interested') && p.last_contact &&
        G.daysBetween(p.last_contact, today) >= FOLLOW_UP_DAYS;
    });
    var yesNotRegistered = people.filter(function (p) { return p.stage === 'said_yes'; });
    var next;
    if (!people.length) next = { kind: 'first', count: 0 };
    else if (yesNotRegistered.length) next = { kind: 'send_link', count: yesNotRegistered.length };
    else if (stale.length) next = { kind: 'follow_up', count: stale.length };
    else next = { kind: 'ask', count: 0 };
    return {
      people: people,
      counts: { asks: people.length, said_yes: count(['said_yes', 'registered']), registered: count(['registered']), declined: count(['declined']) },
      goals: goals,
      next: next
    };
  }

  return {
    LOG_STAGES: LOG_STAGES,
    validateNew: validateNew,
    validateFollowUp: validateFollowUp,
    findDuplicate: findDuplicate,
    hub: hub
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Invites;
}
