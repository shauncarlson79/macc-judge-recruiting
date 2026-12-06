/**
 * Roster admin: admins add, edit, and deactivate club members and families (rules in src/shared/roster.js).
 * Every call checks the session and the admin role here on the server. People are never deleted; making someone
 * inactive signs them out on their next action, because every call checks the roster (Auth.session).
 *
 * - rosterData: families and people (with emails, full last names, and phones) for the roster screen. Admins only.
 * - rosterSave: add or change one person, optionally creating their family. Written under the lock, with an
 *   AuditLog row that names only the fields changed, never emails or names.
 *
 * Browser-callable: rosterData, rosterSave (pinned by test/schema.test.js).
 */
var AdminApi = (function () {
  'use strict';

  function refuse(message) { return { ok: false, message: message }; }

  /** Signed-in admin, or a refusal. */
  function gate(token) {
    var s = Auth.session(token);
    if (!s) return { error: { ok: false, signedIn: false } };
    if (s.me.role !== 'admin') return { error: refuse('Only an admin can manage the roster.') };
    return { s: s };
  }

  function byName(a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; }

  function data(meId) {
    var families = Db.readTable('Families').filter(function (f) { return f.id && Access.isActive(f); })
      .map(function (f) { return { id: String(f.id).trim(), name: String(f.name) }; }).sort(byName);
    var people = Db.readTable('Roster').filter(function (r) { return r.id; }).map(function (r) {
      return {
        id: String(r.id).trim(), first_name: r.first_name, last_name: String(r.last_name || ''), last_initial: r.last_initial,
        phone: String(r.phone || ''), email: r.email, role: r.role,
        family_id: String(r.family_id || '').trim(), is_student: String(r.is_student).trim().toUpperCase() === 'TRUE', active: Access.isActive(r)
      };
    }).sort(function (a, b) {
      return (b.active - a.active) || byName({ name: a.first_name + a.last_initial }, { name: b.first_name + b.last_initial });
    });
    return { ok: true, me: meId, roles: Roster.ROLES, families: families, people: people };
  }

  function rosterData(token) {
    var g = gate(token);
    return g.error || data(String(g.s.me.id).trim());
  }

  function rosterSave(token, person) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = String(g.s.me.id).trim();
    var done = Db.withLock(function () {
      // Checked again under the lock against the current tabs, so two admins can't both take the same email, and an
      // admin made inactive or demoted while this call waited for the lock can't still save.
      var roster = Db.readTable('Roster');
      var meRow = roster.filter(function (r) { return String(r.id).trim() === meId; })[0];
      if (!meRow || !Access.isValidMember(meRow)) return { ok: false, signedIn: false };
      if (meRow.role !== 'admin') return refuse('Only an admin can manage the roster.');
      // The caller's own sign-in may have been ended while this call waited (for example, their email was changed).
      var myHash = Auth.sha256Hex(token);
      var live = Db.readTable('Sessions').some(function (r) { return r.token_hash === myHash && Date.parse(r.expires_at) > authNow_(); });
      if (!live) return { ok: false, signedIn: false };
      var families = Db.readTable('Families');
      var checked = Roster.validatePerson(person, roster, families, meId);
      if (!checked.ok) return checked;
      var v = checked.value;
      var now = new Date(authNow_()).toISOString();
      if (checked.newFamily) {
        v.family_id = 'fam-' + Utilities.getUuid();
        Db.append('Families', { id: v.family_id, name: checked.newFamily, active: 'TRUE' });
      }
      var id = person && typeof person.id === 'string' ? person.id.trim() : '';
      var summary;
      if (id) {
        var row = roster.filter(function (r) { return String(r.id).trim() === id; })[0];
        var fields = Roster.changedFields(row, v);
        if (!fields.length) return refuse('Nothing to save.');
        if (!Db.update('Roster', 'id', id, v)) return refuse('That person wasn’t found. Please reload the roster.');
        summary = 'Changed ' + fields.join(', ');
        // A new email or making someone inactive ends their sign-ins (yours stays if you edit yourself).
        // Emails are compared ignoring case, as sign-in does, so a capitalized email typed into the sheet isn't a change.
        if (Access.normalizeEmail(row.email) !== v.email || (fields.indexOf('active') >= 0 && v.active === 'FALSE')) {
          var ended = Auth.revokeSessions(id, token);
          if (ended) summary += '; ended ' + ended + ' sign-in' + (ended === 1 ? '' : 's');
        }
      } else {
        id = 'r-' + Utilities.getUuid();
        v.id = id;
        Db.append('Roster', v);
        summary = 'Added a ' + v.role;
      }
      Db.append('AuditLog', {
        at: now, actor_id: meId, action: 'roster_save', table: 'Roster', row_id: id,
        summary: summary + (checked.newFamily ? ' (new family)' : '')
      });
      return { ok: true, id: id };
    });
    if (!done.ok) return done;
    var out = data(meId);
    out.saved = done.id;
    return out;
  }

  return { rosterData: rosterData, rosterSave: rosterSave };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function rosterData(token) { return publicCall_(function () { return AdminApi.rosterData(token); }); }
function rosterSave(token, person) { return publicCall_(function () { return AdminApi.rosterSave(token, person); }); }
