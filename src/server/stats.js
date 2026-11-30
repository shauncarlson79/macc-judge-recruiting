/**
 * Public progress and the admin's daily slot count.
 *
 * - publicStats: no sign-in. Totals and dates only (src/shared/stats.js), cached for 5 minutes.
 * - saveSnapshot: admins only, checked here on the server. One Snapshots row per day; saving the same day again
 *   replaces it. Every save is written to the AuditLog and clears the public cache.
 *
 * Browser-callable: publicStats, saveSnapshot (pinned by test/schema.test.js).
 */
var StatsApi = (function () {
  'use strict';

  var CACHE_KEY = 'public-stats:v1';
  var CACHE_SECONDS = 300;

  function cache() { return CacheService.getScriptCache(); }

  function todayFor(cfg) {
    return Goals.todayIn(cfg.timezone || Goals.DEFAULT_TZ, new Date(authNow_()));
  }

  function publicStats() {
    var hit = cache().get(CACHE_KEY);
    if (hit) {
      try { return JSON.parse(hit); } catch (e) { /* rebuild below */ }
    }
    var cfg = Db.config().values;
    var out = Stats.build({
      config: cfg,
      milestones: Db.readTable('Milestones'),
      snapshots: Db.readTable('Snapshots'),
      today: todayFor(cfg)
    });
    out.ok = true;
    cache().put(CACHE_KEY, JSON.stringify(out), CACHE_SECONDS);
    return out;
  }

  function refuse(message) { return { ok: false, message: message }; }

  function saveSnapshot(token, entry) {
    var s = Auth.session(token);
    if (!s) return { ok: false, signedIn: false };
    if (s.me.role !== 'admin') return refuse('Only an admin can enter the slot count.');

    var e = entry && typeof entry === 'object' ? entry : {};
    var cfg = Db.config().values;
    var today = todayFor(cfg);
    var date = String(e.date == null ? '' : e.date).trim();
    if (!Stats.realDate(date)) return refuse('Pick a date.');
    if (date > today) return refuse('The date can\'t be in the future.');
    if (date < cfg.recruiting_start) return refuse('The date is before recruiting started (' + cfg.recruiting_start + ').');
    if (date > cfg.tournament_end) return refuse('The date is after the tournament ended (' + cfg.tournament_end + ').');
    var slots = Stats.count(e.slots);
    if (slots === null) return refuse('Slots filled must be a whole number, 0 or more.');
    var judgesText = String(e.judges == null ? '' : e.judges).trim();
    var judges = judgesText === '' ? '' : Stats.count(judgesText);
    if (judges === null) return refuse('Judges must be a whole number, 0 or more, or left blank.');

    Db.withLock(function () {
      var row = { slots_filled: String(slots), judges: String(judges), source: 'manual' };
      // Replace every row for this day, so a duplicate pasted into the sheet can't hide the new count.
      if (!Db.update('Snapshots', 'date', date, row, { all: true })) {
        Db.append('Snapshots', { date: date, slots_filled: row.slots_filled, judges: row.judges, asks: '', source: 'manual' });
      }
      Db.append('AuditLog', {
        at: new Date(authNow_()).toISOString(), actor_id: s.me.id, action: 'snapshot_save', table: 'Snapshots', row_id: date,
        summary: 'Slots ' + slots + (judges === '' ? '' : ', judges ' + judges)
      });
    });
    cache().remove(CACHE_KEY);
    return { ok: true, stats: publicStats() };
  }

  return { publicStats: publicStats, saveSnapshot: saveSnapshot, CACHE_KEY: CACHE_KEY };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function publicStats() { return publicCall_(function () { return StatsApi.publicStats(); }); }
function saveSnapshot(token, entry) { return publicCall_(function () { return StatsApi.saveSnapshot(token, entry); }); }
