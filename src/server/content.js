/**
 * The members' Guide (src/shared/content.js): scripts, email templates, prayer, social media policy, videos, and
 * resources. Signed-in members only; it reads only the ScriptLibrary, Resources, and UserScripts tabs, never invite or
 * roster data beyond the signed-in person's own id.
 *
 * - memberContent: the Guide, plus the signed-in person's own versions of scripts ("mine"), each flagged when the
 *   club's original has changed since it was saved.
 * - myScriptSave: save the signed-in person's own version of one script (rules in src/shared/library.js), or with
 *   html null go back to the club's version. Only ever reads or writes that person's own rows, plus one AuditLog row
 *   that names the action, never the words.
 *
 * - memberWarmup: right after sign-in, the Guide, organizations, and Club progress in one call instead of three (speed
 *   audit Q6). Each part is exactly what memberContent, orgData, and clubBoard answer, checked the same way.
 *
 * Browser-callable: memberContent, myScriptSave, memberWarmup (pinned by test/schema.test.js).
 */
var ContentApi = (function () {
  'use strict';

  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  // {placeholders} in the scripts and links are filled from the club's settings (src/shared/content.js).
  function guide() { return Content.guide(Db.readTable('ScriptLibrary'), Db.readTable('Resources'), Db.config().values); }

  /** The person's saved versions, by script id, for scripts still in the Guide. A blank html means "none". */
  function mine(meId, scripts) {
    var current = {};
    scripts.forEach(function (s) { current[s.id] = s.version; });
    var out = {};
    var values = Content.placeholders(Db.config().values); // a saved copy's {placeholders} are filled like the Guide's
    Db.readTable('UserScripts').forEach(function (r) {
      var id = trimmed(r.script_id);
      if (trimmed(r.roster_id) !== meId || !Object.prototype.hasOwnProperty.call(current, id) || !trimmed(r.html)) return;
      out[id] = { html: Content.fill(String(r.html), values, true), outdated: (Number(trimmed(r.based_on_version)) || 1) < (Number(current[id]) || 1) };
    });
    return out;
  }

  function memberContent(token) {
    var s = Auth.session(token);
    if (!s) return { ok: false, signedIn: false };
    var g = guide();
    return { ok: true, guide: g, mine: mine(trimmed(s.me.id), g.scripts) };
  }

  function myScriptSave(token, scriptId, html) {
    var s = Auth.session(token);
    if (!s) return { ok: false, signedIn: false };
    var meId = trimmed(s.me.id), id = typeof scriptId === 'string' ? scriptId.trim() : '';
    var reset = html === null;
    var c = reset ? { ok: true, value: '' } : Library.checkCopy(html);
    if (!c.ok) return c;
    var done = Db.withLock(function () {
      // Checked again under the lock: someone made inactive or signed out while this call waited can't save.
      var meRow = Db.readTable('Roster').filter(function (r) { return trimmed(r.id) === meId; })[0];
      if (!meRow || !Access.isValidMember(meRow)) return { ok: false, signedIn: false };
      var myHash = Auth.sha256Hex(token);
      var live = Db.readTable('Sessions').some(function (r) { return r.token_hash === myHash && Date.parse(r.expires_at) > authNow_(); });
      if (!live) return { ok: false, signedIn: false };
      var script = guide().scripts.filter(function (x) { return x.id === id; })[0];
      if (!script) return { ok: false, message: 'That script isn’t in the Guide any more. Please reload.' };
      var row = { html: c.value, based_on_version: script.version, updated_at: new Date(authNow_()).toISOString() };
      // Going back to the club's version blanks the person's row; a blank row counts as no version of their own.
      // Every matching row (a duplicate pasted into the sheet would otherwise keep showing the old words).
      var updated = Db.update('UserScripts', 'roster_id', meId, row, { all: true, where: { script_id: id } });
      if (!updated && !reset) {
        row.roster_id = meId;
        row.script_id = id;
        Db.append('UserScripts', row);
      }
      // Names the action only, never the person's words. A reset with no saved copy changed nothing, so it isn't logged.
      if (updated || !reset) Db.append('AuditLog', { at: row.updated_at, actor_id: meId, action: 'my_script_save', table: 'UserScripts', row_id: id,
        summary: reset ? 'Went back to the club version' : 'Saved own version' });
      return { ok: true };
    });
    if (!done.ok) return done;
    return memberContent(token);
  }

  /** Runs one part of the warm-up; a part that fails is left out and that screen loads it on first visit. */
  function part(fn) {
    try { return fn(); } catch (e) { return { ok: false }; }
  }

  // Each part checks the session again (Roster and Sessions reads are reused within the request, so this costs no
  // extra sheet reads). A sign-in that ended partway is answered as signed out, like any other call (PR #81 review).
  function memberWarmup(token) {
    if (!Auth.session(token)) return { ok: false, signedIn: false };
    var out = {
      ok: true,
      content: part(function () { return memberContent(token); }),
      orgs: part(function () { return OrgsApi.orgData(token); }),
      board: part(function () { return BoardApi.clubBoard(token); })
    };
    var ended = [out.content, out.orgs, out.board].some(function (p) { return p && p.signedIn === false; });
    return ended ? { ok: false, signedIn: false } : out;
  }

  return { memberContent: memberContent, myScriptSave: myScriptSave, memberWarmup: memberWarmup };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function memberContent(token) { return publicCall_(function () { return ContentApi.memberContent(token); }); }
function myScriptSave(token, scriptId, html) { return publicCall_(function () { return ContentApi.myScriptSave(token, scriptId, html); }); }
function memberWarmup(token) { return publicCall_(function () { return ContentApi.memberWarmup(token); }); }
