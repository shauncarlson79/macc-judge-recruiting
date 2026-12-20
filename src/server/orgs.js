/**
 * Organization tracker (rules in src/shared/orgs.js). Every call checks the session; changes also check that the
 * signed-in person may act for the student they claim for (Access.canActFor) or may edit the organization
 * (the claimed student's family, or an admin).
 *
 * - orgData: every organization with status and who it's claimed for; notes and contacts only where allowed.
 * - orgSave: one change, written under the lock: add (claimed for the student), claim an open one, set status,
 *   save notes, log a contact (method, date, short note), release, or (admins) reassign to another student.
 *   "update" sends a contact, a status, and notes together: all of them are saved, or none (instant saves, Owner
 *   approved Dec 20 2026). With a one-time request id, a repeat of a save that went through isn't saved twice.
 *   AuditLog rows name the action only, never notes, contact details, or outcomes.
 *
 * Browser-callable: orgData, orgSave (pinned by test/schema.test.js).
 */
var OrgsApi = (function () {
  'use strict';

  function refuse(message) { return { ok: false, message: message }; }

  function todayFor(cfg) {
    return Goals.todayIn(cfg.timezone || Goals.DEFAULT_TZ, new Date(authNow_()));
  }

  function lookup(rows) {
    return rows.filter(function (r) { return r.id && Access.isActive(r); })
      .sort(function (a, b) { return Number(a.sort) - Number(b.sort); })
      .map(function (r) { return { id: String(r.id).trim(), label: r.label }; });
  }

  function data(s) {
    var cfg = Db.config().values;
    var cats = Db.readTable('OrgCategories'), methods = Db.readTable('ContactMethods');
    return {
      ok: true,
      today: todayFor(cfg),
      recruiting_start: cfg.recruiting_start,
      categories: lookup(cats),
      methods: lookup(methods),
      retired_labels: Settings.retiredLabels([cats, methods]), // so existing organizations still show retired names
      statuses: Orgs.STATUSES,
      orgs: Orgs.list(Db.readTable('Organizations'), Db.readTable('OrgContacts'), s.me, s.roster)
    };
  }

  function orgData(token) {
    var s = Auth.session(token);
    return s ? data(s) : { ok: false, signedIn: false };
  }

  var ACTIONS = ['add', 'claim', 'status', 'notes', 'contact', 'release', 'reassign', 'update'];

  // One-time request ids, as for Log an invite (src/server/invites.js): kept 6 hours, per person.
  var REQUEST_PREFIX = 'req:v1:org:';
  var REQUEST_SECONDS = 6 * 60 * 60;
  /** The cache key for this person's request id: '' when none was sent, null when it isn't a valid id. */
  function requestKey(meId, requestId) {
    if (requestId === undefined || requestId === null || requestId === '') return '';
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(requestId)) return null;
    return REQUEST_PREFIX + Auth.sha256Hex(meId + ':' + requestId);
  }
  function requestDone(key) {
    if (!key) return false;
    try { return !!CacheService.getScriptCache().get(key); } catch (e) { return false; }
  }
  function rememberRequest(key) {
    if (key) { try { CacheService.getScriptCache().put(key, '1', REQUEST_SECONDS); } catch (e) { /* best effort */ } }
  }
  function forgetRequest(key) {
    if (key) { try { CacheService.getScriptCache().remove(key); } catch (e) { /* best effort */ } }
  }

  /** ContactMethods with trimmed ids, so a stray space typed into the sheet doesn't break matching. */
  function methods() {
    return Db.readTable('ContactMethods').map(function (r) {
      var o = {};
      Object.keys(r).forEach(function (k) { o[k] = r[k]; });
      o.id = String(r.id == null ? '' : r.id).trim();
      return o;
    });
  }

  function orgSave(token, actorId, change, requestId) {
    var s = Auth.session(token);
    if (!s) return { ok: false, signedIn: false };
    var c = change && typeof change === 'object' ? change : {};
    if (ACTIONS.indexOf(c.action) < 0) return refuse('Nothing to save.');
    var cfg = Db.config().values;
    var meId = String(s.me.id).trim();
    var rk = requestKey(meId, requestId);
    if (rk === null) return refuse('That didn\u2019t save. Please reload the page and try again.');
    var fresh = null;
    var remembered = false;
    var done;
    try {
    done = Db.withLock(function () {
      // Checked again under the lock: the caller may have been made inactive, demoted, or signed out (for example,
      // their email changed) while this call waited, and the student they claim for may no longer be active.
      var roster = Db.readTable('Roster');
      var me = roster.filter(function (r) { return String(r.id).trim() === meId; })[0];
      if (!me || !Access.isValidMember(me)) return { ok: false, signedIn: false };
      var myHash = Auth.sha256Hex(token);
      var live = Db.readTable('Sessions').some(function (r) { return r.token_hash === myHash && Date.parse(r.expires_at) > authNow_(); });
      if (!live) return { ok: false, signedIn: false };
      fresh = { me: me, roster: roster };
      if (requestDone(rk)) return { ok: true, id: typeof c.org_id === 'string' ? c.org_id.trim() : '' }; // went through already
      var claimsFor = c.action === 'add' || c.action === 'claim';
      if (claimsFor && !Orgs.canClaimFor(me, roster, actorId)) return refuse('Organizations are claimed for a student. Pick a student in “who’s recruiting”.');
      var student = claimsFor ? actorId.trim() : '';
      var orgs = Db.readTable('Organizations');
      var now = new Date(authNow_()).toISOString();
      var audit = function (id, what) {
        Db.append('AuditLog', { at: now, actor_id: meId, action: 'org_' + c.action, table: 'Organizations', row_id: id, summary: what });
      };
      if (c.action === 'add') {
        var checked = Orgs.validateNew(c.org, Db.readTable('OrgCategories'));
        if (!checked.ok) return checked;
        var dup = Orgs.findDuplicate(checked.value.name, orgs);
        if (dup) {
          // Claimable only on the same terms as the claim action: no one holds it and it's Open.
          var open = !String(dup.claimed_by_id || '').trim() && Orgs.statusOf(dup) === 'open';
          return { ok: false, duplicate: { id: String(dup.id).trim(), name: dup.name, claimed: !open },
            message: open ? 'That organization is already on the list. You can claim it.' : 'That organization is already on the list and isn\u2019t open to claim.' };
        }
        var id = 'org-' + Utilities.getUuid();
        var v = checked.value;
        Db.append('Organizations', {
          id: id, name: v.name, category_id: v.category_id, public_contact: v.public_contact, claimed_by_id: student,
          status_id: 'claimed', notes: v.notes, created_at: now, updated_at: now
        });
        audit(id, 'Added and claimed for ' + student);
        return { ok: true, id: id };
      }
      var wanted = typeof c.org_id === 'string' ? c.org_id.trim() : '';
      var org = wanted ? orgs.filter(function (o) { return String(o.id).trim() === wanted; })[0] : null;
      if (!org) return refuse('That organization wasn’t found. Please reload.');
      var claimed = String(org.claimed_by_id || '').trim();
      var status = Orgs.statusOf(org);
      var patch = { updated_at: now };
      var summary = '';
      var contact = null;
      if (c.action === 'claim') {
        if (claimed || status !== 'open') return refuse('Someone already claimed that organization.');
        patch.claimed_by_id = student;
        patch.status_id = 'claimed';
        summary = 'Claimed for ' + student;
      } else if (c.action === 'reassign') {
        if (me.role !== 'admin') return refuse('Only an admin can reassign an organization.');
        var to = typeof c.to_id === 'string' ? c.to_id.trim() : '';
        if (!Orgs.isStudentRow(Orgs.rowById(roster, to))) return refuse('Pick a student to reassign it to.');
        patch.claimed_by_id = to;
        if (status === 'open') patch.status_id = 'claimed';
        // Notes belong to the family; they don't pass to a different family.
        if (!Orgs.sameFamily(Orgs.rowById(roster, to), Orgs.rowById(roster, claimed))) patch.notes = '';
        summary = 'Reassigned to ' + to;
      } else {
        if (!claimed) return refuse('Claim it first.');
        if (!Orgs.canEdit(me, roster, org)) return refuse('Only the family it’s claimed for, or an admin, can change that.');
        if (c.action === 'status') {
          var st = Orgs.validateStatus(c.status_id);
          if (!st.ok) return st;
          patch.status_id = st.value;
          summary = 'Status ' + st.value;
        } else if (c.action === 'notes') {
          var n = Orgs.validateNotes(c.notes);
          if (!n.ok) return n;
          patch.notes = n.value;
          summary = 'Notes changed';
        } else if (c.action === 'contact') {
          var f = Invites.validateFollowUp(c.contact, methods(), todayFor(cfg), cfg.recruiting_start);
          if (!f.ok) return f;
          contact = f.value;
          if (status === 'claimed') patch.status_id = 'contacted';
          summary = 'Contact logged (' + f.value.method_id + ')';
        } else if (c.action === 'update') {
          // Every part is checked before anything is written, so a refusal saves none of them.
          var said = [];
          if (c.contact !== undefined && c.contact !== null) {
            var fu = Invites.validateFollowUp(c.contact, methods(), todayFor(cfg), cfg.recruiting_start);
            if (!fu.ok) return fu;
            contact = fu.value;
            said.push('Contact logged (' + fu.value.method_id + ')');
          }
          if (c.status_id !== undefined && c.status_id !== null) {
            var ust = Orgs.validateStatus(c.status_id);
            if (!ust.ok) return ust;
            patch.status_id = ust.value;
            said.push('Status ' + ust.value);
          } else if (contact && status === 'claimed') patch.status_id = 'contacted'; // as a contact on its own does
          if (c.notes !== undefined && c.notes !== null) {
            var un = Orgs.validateNotes(c.notes);
            if (!un.ok) return un;
            patch.notes = un.value;
            said.push('Notes changed');
          }
          if (!said.length) return refuse('Nothing to save.');
          summary = said.join(', ');
        } else if (c.action === 'release') {
          patch.claimed_by_id = '';
          patch.status_id = 'open';
          patch.notes = ''; // the family's notes don't pass to whoever claims it next
          summary = 'Released';
        }
      }
      // Update the organization first; a contact row is added only once that worked, so a failed save leaves no orphan.
      if (!Db.update('Organizations', 'id', wanted, patch)) return refuse('That organization wasn’t found. Please reload.');
      if (contact) {
        Db.append('OrgContacts', {
          id: 'oct-' + Utilities.getUuid(), org_id: wanted, method_id: contact.method_id, contact_date: contact.contact_date,
          // Filed under the claimed family: an admin's contact for another family belongs to that family's history
          // (the AuditLog still names the admin). A family member's own entry stays theirs.
          outcome: contact.outcome, follow_up_date: '', created_at: now,
          entered_by_id: Orgs.sameFamily(me, Orgs.rowById(roster, claimed)) ? meId : claimed
        });
      }
      audit(wanted, summary);
      if (rk) {
        SpreadsheetApp.flush(); // saved to the sheet before the id is kept (see logInvite)
        rememberRequest(rk);
        remembered = true;
      }
      return { ok: true, id: wanted };
    });
    } catch (e) {
      if (remembered) forgetRequest(rk); // the save didn't go through after all (the flush failed): not done
      throw e;
    }
    if (!done.ok) return done;
    var out = data(fresh || s);
    out.saved = done.id;
    return out;
  }

  return { orgData: orgData, orgSave: orgSave };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function orgData(token) { return publicCall_(function () { return OrgsApi.orgData(token); }); }
function orgSave(token, actorId, change, requestId) { return publicCall_(function () { return OrgsApi.orgSave(token, actorId, change, requestId); }); }
