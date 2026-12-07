/**
 * Public progress.
 *
 * - publicStats: no sign-in. Totals and dates only (src/shared/stats.js), cached for 5 minutes. The daily Snapshots
 *   rows come from the Registered judges list (src/server/admin-judges.js writes today's row on every change).
 *
 * Browser-callable: publicStats (pinned by test/schema.test.js).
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

  return { publicStats: publicStats, CACHE_KEY: CACHE_KEY };
})();

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function publicStats() { return publicCall_(function () { return StatsApi.publicStats(); }); }
