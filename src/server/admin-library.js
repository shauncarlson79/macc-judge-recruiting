/**
 * Template library (rules in src/shared/library.js): admins add, edit, move, and retire the Guide's scripts and links
 * in the app instead of the sheet. Every call checks the session and the admin role here on the server. Nothing is
 * deleted: rows are retired and can be restored.
 *
 * Until a tab has rows, the Guide shows the club's starter scripts and links (src/shared/guide-library.js). The first
 * save to a tab copies every starter row into it, so nothing disappears and the starters become editable.
 *
 * - libraryData: every script and link (retired ones too), and whether each list is still the starters. Admins only.
 * - librarySave: one change, written under the lock with an AuditLog row naming only what changed.
 *   change: { kind: 'script', id?, kind_of, title, subject, html, active } | { kind: 'resource', id?, title, url,
 *           category, audience, active } | { kind: 'move', table: 'ScriptLibrary' | 'Resources', id, dir }
 *
 * Browser-callable: libraryData, librarySave (pinned by test/schema.test.js).
 */
var LibraryApi = (function () {
  'use strict';

  var TABLES = ['ScriptLibrary', 'Resources'];
  var KINDS = ['script', 'resource', 'move'];

  function refuse(message) { return { ok: false, message: message }; }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  function gate(token) {
    var s = Auth.session(token);
    if (!s) return { error: { ok: false, signedIn: false } };
    if (s.me.role !== 'admin') return { error: refuse('Only an admin can change the library.') };
    return { s: s };
  }

  function hasRows(rows) { return rows.some(function (r) { return trimmed(r.id); }); }

  function bySort(a, b) { return (Number(a.sort) || 0) - (Number(b.sort) || 0); }

  function data() {
    var sheetScripts = Db.readTable('ScriptLibrary'), sheetLinks = Db.readTable('Resources');
    var lib = Content.library();
    var scripts = (hasRows(sheetScripts) ? sheetScripts : lib.scripts).filter(function (r) { return trimmed(r.id); }).map(function (r) {
      // Kinds and "in use" are read the way the Guide reads them (src/shared/content.js), so both screens agree.
      return { id: trimmed(r.id), kind: Content.kindOf(r.kind), title: trimmed(r.title), subject: trimmed(r.subject),
        html: String(r.html == null ? '' : r.html), version: trimmed(r.version) || '1', sort: r.sort, active: Boolean(Content.isActive(r)) };
    }).sort(bySort);
    var links = (hasRows(sheetLinks) ? sheetLinks : lib.resources).filter(function (r) { return trimmed(r.id); }).map(function (r) {
      return { id: trimmed(r.id), title: trimmed(r.title), url: trimmed(r.url), category: trimmed(r.category).toLowerCase(),
        audience: trimmed(r.audience).toLowerCase() === 'members' ? 'members' : 'public', sort: r.sort, active: Boolean(Content.isActive(r)) };
    }).sort(bySort);
    return {
      ok: true, scripts: scripts, resources: links, kinds: Content.KINDS, categories: Content.CATEGORIES,
      starters: { scripts: !hasRows(sheetScripts), resources: !hasRows(sheetLinks) }
    };
  }

  function libraryData(token) {
    var g = gate(token);
    return g.error || data();
  }

  /** Copies the starter rows into an empty tab, once, so editing one of them keeps all the others. */
  function seed(table, now) {
    if (hasRows(Db.readTable(table))) return;
    var lib = Content.library();
    (table === 'ScriptLibrary' ? lib.scripts : lib.resources).forEach(function (r) {
      var row = {};
      Object.keys(r).forEach(function (k) { row[k] = r[k]; });
      if (table === 'ScriptLibrary') row.updated_at = now;
      Db.append(table, row);
    });
  }

  /** The rows a change is checked against: the tab's, or the starters while the tab is still empty. */
  function current(table) {
    var rows = Db.readTable(table);
    if (hasRows(rows)) return rows;
    var lib = Content.library();
    return table === 'ScriptLibrary' ? lib.scripts : lib.resources;
  }

  /** Applies one checked change. Returns { ok, table, rowId, summary } or a refusal. */
  function apply(change, now) {
    var kind = change && change.kind;
    if (KINDS.indexOf(kind) < 0) return refuse('Something went wrong. Please try again.');
    var table = kind === 'script' ? 'ScriptLibrary' : kind === 'resource' ? 'Resources' : trimmed(change.table);
    if (TABLES.indexOf(table) < 0) return refuse('Something went wrong. Please try again.');
    // Everything is checked first; the starters are copied into an empty tab only once the change is accepted.
    var rows = current(table);
    if (kind === 'move') {
      var order = Library.moveRow(rows, change.id, change.dir);
      if (!order.length) return refuse('That can’t move that way.');
      seed(table, now);
      // Only rows whose number changes are written (usually two), so a move stays quick on long lists.
      var was = {};
      rows.forEach(function (r) { was[trimmed(r.id)] = trimmed(r.sort); });
      order.forEach(function (o) { if (was[o.id] !== o.sort) Db.update(table, 'id', o.id, { sort: o.sort }); });
      return { ok: true, table: table, rowId: trimmed(change.id), summary: 'Moved ' + (change.dir === 'up' ? 'up' : 'down') };
    }
    var item = {};
    Object.keys(change).forEach(function (k) { item[k] = change[k]; });
    if (kind === 'script') item.kind = change.kind_of; // `kind` names the change; `kind_of` is the script's kind
    var c = kind === 'script' ? Library.checkScript(item, rows) : Library.checkResource(item, rows);
    if (!c.ok) return c;
    seed(table, now);
    if (kind === 'script') c.value.updated_at = now;
    var id = trimmed(change.id);
    if (c.isNew) {
      id = (kind === 'script' ? 'sl-' : 'res-') + Utilities.getUuid();
      c.value.id = id;
      Db.append(table, c.value);
    } else {
      Db.update(table, 'id', id, c.value);
    }
    var noun = kind === 'script' ? 'a script' : 'a link';
    return { ok: true, table: table, rowId: id, summary: c.isNew ? 'Added ' + noun : c.value.active === 'TRUE' ? 'Changed ' + noun : 'Retired ' + noun };
  }

  function librarySave(token, change) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = trimmed(g.s.me.id);
    var done = Db.withLock(function () {
      // Checked again under the lock: an admin demoted, made inactive, or signed out while this call waited can't save.
      var meRow = Db.readTable('Roster').filter(function (r) { return trimmed(r.id) === meId; })[0];
      if (!meRow || !Access.isValidMember(meRow)) return { ok: false, signedIn: false };
      if (meRow.role !== 'admin') return refuse('Only an admin can change the library.');
      var myHash = Auth.sha256Hex(token);
      var live = Db.readTable('Sessions').some(function (r) { return r.token_hash === myHash && Date.parse(r.expires_at) > authNow_(); });
      if (!live) return { ok: false, signedIn: false };
      var now = new Date(authNow_()).toISOString();
      var r = apply(change || {}, now);
      if (!r.ok) return r;
      Db.append('AuditLog', { at: now, actor_id: meId, action: 'library_save', table: r.table, row_id: r.rowId, summary: r.summary });
      return r;
    });
    if (!done.ok) return done;
    var out = data();
    out.saved = done.rowId;
    return out;
  }

  return { libraryData: libraryData, librarySave: librarySave };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function libraryData(token) { return publicCall_(function () { return LibraryApi.libraryData(token); }); }
function librarySave(token, change) { return publicCall_(function () { return LibraryApi.librarySave(token, change); }); }
