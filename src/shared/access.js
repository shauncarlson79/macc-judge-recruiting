/**
 * Who may act for whom. Pure rules, shared by the server and tests. No sheet access.
 *
 * - admin: themselves and every active student and parent ("Recruit as"; not other admins)
 * - parent: themselves and the active students in their family
 * - student: themselves only
 * - anything else (unknown role, inactive person): nobody, so access fails closed
 *
 * Only id, first name, last name, last initial, and role leave this module, never emails or phones. Signed-in
 * members see full names (RFC #67); the initial is the fallback for someone saved before full last names were kept.
 */
var Access = (function () {
  'use strict';

  var ROLES = ['admin', 'parent', 'student'];

  /** Lowercase, trimmed email, or '' if it doesn't look like an email. */
  function normalizeEmail(value) {
    var s = String(value == null ? '' : value).trim().toLowerCase();
    if (s.length > 254 || !/^[^@\s"'<>]+@[^@\s"'<>]+\.[^@\s"'<>]+$/.test(s)) return '';
    return s;
  }

  function isActive(row) {
    return String(row && row.active).toUpperCase() === 'TRUE';
  }

  function isStudent(row) {
    return String(row && row.is_student).toUpperCase() === 'TRUE';
  }

  /** A roster row that may sign in: active, has an id, and has exactly one of the known roles. */
  function isValidMember(row) {
    return Boolean(row && row.id && isActive(row) && ROLES.indexOf(row.role) >= 0);
  }

  function text(v) { return String(v == null ? '' : v).trim(); }

  function publicPerson(row) {
    return { id: row.id, first_name: row.first_name, last_initial: row.last_initial, last_name: text(row.last_name), role: row.role };
  }

  /** "First Last" for signed-in screens, or "First L." for someone saved before full last names were kept. */
  function displayName(row) {
    if (!row) return '';
    var last = text(row.last_name) || (text(row.last_initial) ? text(row.last_initial) + '.' : '');
    return (text(row.first_name) + ' ' + last).trim();
  }

  /** People this roster member may act for, starting with themselves. */
  function actorsFor(me, roster) {
    if (!isValidMember(me)) return [];
    var people = (roster || []).filter(isValidMember);
    var others = [];
    if (me.role === 'admin') {
      // By role as well as the student flag, so an admin row left marked as a student is never included.
      others = people.filter(function (r) { return (isStudent(r) && r.role === 'student') || r.role === 'parent'; });
    } else if (me.role === 'parent' && me.family_id) {
      others = people.filter(function (r) { return isStudent(r) && r.family_id === me.family_id; });
    }
    var out = [publicPerson(me)];
    others.forEach(function (r) { if (r.id !== me.id) out.push(publicPerson(r)); });
    return out;
  }

  function canActFor(me, roster, actorId) {
    return actorsFor(me, roster).some(function (a) { return a.id === actorId; });
  }

  /** Compares two strings in time that doesn't depend on where they first differ. */
  function safeEqual(a, b) {
    a = String(a);
    b = String(b);
    var diff = a.length ^ b.length;
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    }
    return diff === 0;
  }

  return {
    ROLES: ROLES,
    normalizeEmail: normalizeEmail,
    isActive: isActive,
    isValidMember: isValidMember,
    actorsFor: actorsFor,
    displayName: displayName,
    canActFor: canActFor,
    safeEqual: safeEqual
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Access;
}
