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
  var MAX = { name: 60, phone: 30, notes: 500, outcome: 200 };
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

  /** Active lookup rows by id. No prototype, so names like "toString" never match. */
  function index(rows) {
    var out = Object.create(null);
    (rows || []).forEach(function (r) { if (r && r.id && A.isActive(r)) out[r.id] = r; });
    return out;
  }

  /** The active lookup row for a string id, or null (arrays and other types never match). */
  function pick(map, id) { return typeof id === 'string' && map[id] ? map[id] : null; }

  /** A stored date or ISO timestamp as YYYY-MM-DD in the tournament time zone, or ''. */
  function dayOf(value, timeZone) {
    var s = String(value == null ? '' : value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var t = Date.parse(s);
    return isNaN(t) ? '' : G.todayIn(timeZone || G.DEFAULT_TZ, new Date(t));
  }

  /** Judge types marked counts_toward_goal = FALSE (current parents) are listed but left out of goal numbers. */
  function countsTowardGoal(row, types) {
    var t = row && typeof row.judge_type_id === 'string' ? types[row.judge_type_id.trim()] : null;
    return !(t && String(t.counts_toward_goal).trim().toUpperCase() === 'FALSE');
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
    if (phoneText && (phoneText.length > MAX.phone || !/^[0-9 ()+.\-]+$/.test(phoneText) || digits(phoneText).length < 7 || digits(phoneText).length > 15)) {
      return fail('That phone number doesn’t look right. You can leave it blank.');
    }
    var types = index(lookups.judgeTypes), rels = index(lookups.relationships);
    var methods = index(lookups.methods), statuses = index(lookups.statuses);
    var rel = pick(rels, e.relationship_id), type = pick(types, e.judge_type_id), method = pick(methods, e.method_id);
    if (!rel) return fail('Pick how you know them.');
    if (!type) return fail('Pick a judge type.');
    if (!method) return fail('Pick how you asked.');
    var status = pick(statuses, e.status_id);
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
        relationship_id: rel.id, judge_type_id: type.id, method_id: method.id,
        status_id: status.id, contact_date: date, notes: notes
      }
    };
  }

  /** Checks a follow-up (another call, text, visit): method, date, optional short outcome. */
  function validateFollowUp(entry, methods, today, recruitingStart) {
    var e = entry && typeof entry === 'object' ? entry : {};
    var method = pick(index(methods), e.method_id);
    if (!method) return fail('Pick how you followed up.');
    var date = text(e.contact_date);
    if (!realDate(date)) return fail('Pick the date.');
    if (date > today) return fail('The date can’t be in the future.');
    if (recruitingStart && date < recruitingStart) return fail('The date is before recruiting started.');
    var outcome = text(e.outcome);
    if (outcome.length > MAX.outcome) return fail('Keep the note to 200 characters.');
    return { ok: true, value: { method_id: method.id, contact_date: date, outcome: outcome } };
  }

  /** The invite's main Note, edited from the person's page. */
  function validateNotes(value) {
    if (typeof value !== 'string') return fail('That note can\u2019t be saved.');
    var notes = text(value);
    if (notes.length > MAX.notes) return fail('Notes can be up to 500 characters.');
    return { ok: true, value: notes };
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
  function findDuplicate(value, invites, timeZone) {
    var name = nameKey(value.first_name, value.last_name);
    var email = value.email ? A.normalizeEmail(value.email) : '';
    var phone = phoneKey(value.phone);
    var found = null;
    (invites || []).forEach(function (r) {
      var same = (name && nameKey(r.first_name, r.last_name) === name) ||
        (email && A.normalizeEmail(r.email) === email) || (phone && phoneKey(r.phone) === phone);
      if (!same) return;
      var date = dayOf(r.created_at, timeZone);
      // A row with no usable date still counts as a duplicate, but never replaces a real date.
      if (!found || (date && (!found.date || date < found.date))) found = { date: date };
    });
    return found;
  }

  /**
   * A student's hub: their invites with stage and last contact, counts, goals, and the next step.
   * invites: Invites rows credited to the student; contacts: all Contacts rows; statuses: Statuses rows.
   */
  function hub(invites, contacts, statuses, goals, today, judgeTypes, timeZone) {
    // Every judge type, retired ones too, so retiring a type never changes how its old invites count.
    var types = Object.create(null);
    (judgeTypes || []).forEach(function (t) { if (t && t.id) types[String(t.id).trim()] = t; });
    var stageOf = Object.create(null);
    (statuses || []).forEach(function (s) { stageOf[s.id] = s.stage; });
    var lastContact = Object.create(null);
    var contactCount = Object.create(null);
    var history = Object.create(null); // every contact with its "What happened?" note, newest first
    (contacts || []).forEach(function (c, n) {
      if (!c || !realDate(String(c.contact_date))) return;
      contactCount[c.invite_id] = (contactCount[c.invite_id] || 0) + 1;
      (history[c.invite_id] = history[c.invite_id] || []).push({
        date: c.contact_date, method_id: c.method_id, outcome: text(c.outcome), at: String(c.created_at || ''), n: n // later rows are newer when date and time tie
      });
      if (!lastContact[c.invite_id] || c.contact_date > lastContact[c.invite_id]) lastContact[c.invite_id] = c.contact_date;
    });
    var people = (invites || []).map(function (r) {
      return {
        id: r.id, first_name: r.first_name, last_name: r.last_name, email: r.email, phone: r.phone,
        relationship_id: r.relationship_id, judge_type_id: r.judge_type_id, status_id: r.status_id,
        stage: stageOf[r.status_id] || 'asked', notes: r.notes, logged: dayOf(r.created_at, timeZone),
        last_contact: lastContact[r.id] || '', contacts: contactCount[r.id] || 0, counts_toward_goal: countsTowardGoal(r, types),
        history: (history[r.id] || []).sort(function (a, b) {
          return a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.at !== b.at ? (a.at < b.at ? 1 : -1) : b.n - a.n;
        }).map(function (h) { return { date: h.date, method_id: h.method_id, outcome: h.outcome }; })
      };
    }).sort(function (a, b) { return a.last_contact < b.last_contact ? 1 : a.last_contact > b.last_contact ? -1 : 0; });
    var counted = people.filter(function (p) { return p.counts_toward_goal; });
    var count = function (stages) { return counted.filter(function (p) { return stages.indexOf(p.stage) >= 0; }).length; };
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
      counts: {
        asks: counted.length, said_yes: count(['said_yes', 'registered']), registered: count(['registered']),
        declined: count(['declined']), not_counted: people.length - counted.length
      },
      goals: goals,
      next: next
    };
  }

  return {
    LOG_STAGES: LOG_STAGES,
    validateNew: validateNew,
    validateFollowUp: validateFollowUp,
    validateNotes: validateNotes,
    findDuplicate: findDuplicate,
    hub: hub
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Invites;
}
