/**
 * Admin settings and lists (rules in src/shared/settings.js). Admins change tournament settings, milestones, and the
 * five pick lists in the app instead of the sheet. Every call checks the session and the admin role here on the server.
 * Nothing is deleted: list items and milestones are retired and can be restored.
 *
 * - settingsData: the editable settings, milestones, and lists (retired items included). Admins only. Also the numbers
 *   the hub works out for the settings left blank (calculated), from the same goal math (InvitesApi.studentGoals).
 * - settingsSave: one change, written under the lock with an AuditLog row naming only what changed. Clears the cached
 *   settings, public numbers, and club board so the change shows at once.
 *   change: { kind: 'setting', key, value } | { kind: 'milestone', id?, date, pct, label, active }
 *         | { kind: 'item', list, id?, label, active, counts_toward_goal?, stage? } | { kind: 'move', list, id, dir }
 *
 * Browser-callable: settingsData, settingsSave (pinned by test/schema.test.js).
 */
var SettingsApi = (function () {
  'use strict';

  var CACHES = ['public-stats:v1', 'club-board:v1'];

  function refuse(message) { return { ok: false, message: message }; }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  function gate(token) {
    var s = Auth.session(token);
    if (!s) return { error: { ok: false, signedIn: false } };
    if (s.me.role !== 'admin') return { error: refuse('Only an admin can change settings.') };
    return { s: s };
  }

  /** What the hub uses right now for each setting that may be left blank, or {} if the sheet's settings can't be used. */
  function calculated(cfg, roster) {
    try {
      var g = InvitesApi.studentGoals(cfg, roster);
      return { avg_slots_per_judge: g.avgSlotsPerJudge, judges_per_student_override: g.judgesPerStudent, asks_per_student_override: g.asksPerStudent };
    } catch (e) {
      return {};
    }
  }

  function data(roster) {
    var configRows = Db.readTable('Config'); // fresh, not the 5-minute cached copy
    var cfg = Schema.parseConfig(configRows);
    var notes = {};
    configRows.forEach(function (r) { notes[trimmed(r.key)] = r.note; });
    var lists = {};
    Object.keys(Settings.LISTS).forEach(function (name) {
      lists[name] = Settings.sorted(Db.readTable(name)).map(function (r) {
        var o = { id: trimmed(r.id), label: r.label, active: Access.isActive(r) };
        if (name === 'JudgeTypes') o.counts_toward_goal = trimmed(r.counts_toward_goal).toUpperCase() !== 'FALSE';
        if (name === 'Statuses') o.stage = trimmed(r.stage);
        return o;
      });
    });
    var milestones = Db.readTable('Milestones').filter(function (r) { return trimmed(r.id); }).map(function (r) {
      return { id: trimmed(r.id), date: trimmed(r.date), pct: Math.round(Number(r.pct) * 100), label: r.label, active: Access.isActive(r) };
    }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return {
      ok: true,
      settings: Settings.KEYS.map(function (k) { return { key: k, value: cfg.values[k] === null ? '' : String(cfg.values[k]), note: notes[k] || '' }; }),
      problems: cfg.problems.filter(function (k) { return Settings.KEYS.indexOf(k) >= 0; }),
      calculated: calculated(cfg.values, roster),
      milestones: milestones, lists: lists, stages: Settings.STAGES
    };
  }

  function settingsData(token) {
    var g = gate(token);
    return g.error || data(g.s.roster);
  }

  /** Applies one checked change. Returns { ok, table, rowId, summary } or a refusal. */
  function apply(change) {
    var kind = change && change.kind;
    if (kind === 'setting') {
      var key = trimmed(change.key);
      var c = Settings.checkSetting(key, change.value, Schema.parseConfig(Db.readTable('Config')).values); // fresh, not cached
      if (!c.ok) return c;
      // Every copy of the key: the app reads the last one, so a duplicate row in the sheet can't hide the change.
      if (!Db.update('Config', 'key', key, { value: c.value }, { all: true })) Db.append('Config', { key: key, value: c.value, note: '' });
      return { ok: true, table: 'Config', rowId: key, summary: 'Changed ' + key };
    }
    if (kind === 'milestone') {
      var cfgNow = Schema.parseConfig(Db.readTable('Config')).values;
      var m = Settings.checkMilestone(change, { rows: Db.readTable('Milestones'), recruiting_start: cfgNow.recruiting_start, tournament_start: cfgNow.tournament_start });
      if (!m.ok) return m;
      var mid = typeof change.id === 'string' ? change.id.trim() : '';
      if (mid) {
        if (!Db.update('Milestones', 'id', mid, m.value)) return refuse('That milestone wasn’t found. Please reload.');
        return { ok: true, table: 'Milestones', rowId: mid, summary: m.value.active === 'TRUE' ? 'Changed a milestone' : 'Retired a milestone' };
      }
      mid = 'ms-' + Utilities.getUuid();
      m.value.id = mid;
      Db.append('Milestones', m.value);
      return { ok: true, table: 'Milestones', rowId: mid, summary: 'Added a milestone' };
    }
    var list = trimmed(change && change.list);
    if (!Object.prototype.hasOwnProperty.call(Settings.LISTS, list)) return refuse('That list can’t be changed here.');
    var rows = Db.readTable(list);
    if (kind === 'item') {
      var it = Settings.checkItem(list, change, rows);
      if (!it.ok) return it;
      if (it.isNew) Db.append(list, it.value);
      else Db.update(list, 'id', it.id, it.value);
      return { ok: true, table: list, rowId: it.id, summary: it.isNew ? 'Added an item' : it.value.active === 'TRUE' ? 'Changed an item' : 'Retired an item' };
    }
    if (kind === 'move') {
      var order = Settings.moveItem(rows, change.id, change.dir);
      if (!order.length) return refuse('That item can’t move that way.');
      order.forEach(function (o) { Db.update(list, 'id', o.id, { sort: o.sort }); });
      return { ok: true, table: list, rowId: trimmed(change.id), summary: 'Moved an item ' + (change.dir === 'up' ? 'up' : 'down') };
    }
    return refuse('Something went wrong. Please try again.');
  }

  function settingsSave(token, change) {
    var g = gate(token);
    if (g.error) return g.error;
    var meId = trimmed(g.s.me.id);
    var done = Db.withLock(function () {
      // Checked again under the lock: an admin demoted, made inactive, or signed out while this call waited can't save.
      var meRow = Db.readTable('Roster').filter(function (r) { return trimmed(r.id) === meId; })[0];
      if (!meRow || !Access.isValidMember(meRow)) return { ok: false, signedIn: false };
      if (meRow.role !== 'admin') return refuse('Only an admin can change settings.');
      var myHash = Auth.sha256Hex(token);
      var live = Db.readTable('Sessions').some(function (r) { return r.token_hash === myHash && Date.parse(r.expires_at) > authNow_(); });
      if (!live) return { ok: false, signedIn: false };
      var r = apply(change);
      if (!r.ok) return r;
      Db.append('AuditLog', { at: new Date(authNow_()).toISOString(), actor_id: meId, action: 'settings_save', table: r.table, row_id: r.rowId, summary: r.summary });
      return r;
    });
    if (!done.ok) return done;
    Db.clearConfigCache();
    CACHES.forEach(function (k) { CacheService.getScriptCache().remove(k); });
    var out = data(g.s.roster);
    out.saved = done.rowId;
    return out;
  }

  return { settingsData: settingsData, settingsSave: settingsSave };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function settingsData(token) { return publicCall_(function () { return SettingsApi.settingsData(token); }); }
function settingsSave(token, change) { return publicCall_(function () { return SettingsApi.settingsSave(token, change); }); }
