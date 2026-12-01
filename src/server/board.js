/**
 * Club progress for signed-in members (src/shared/board.js): student and family standings by asks and by
 * "said yes", club asks per week, and where invites stand. Counts and names only; never details of the people invited.
 * The club-wide part is cached for 5 minutes; each viewer's own places are added per request.
 *
 * Browser-callable: clubBoard (pinned by test/schema.test.js).
 */
var BoardApi = (function () {
  'use strict';

  var CACHE_KEY = 'club-board:v1';
  var CACHE_SECONDS = 300;

  function cache() { return CacheService.getScriptCache(); }

  function built(roster) {
    var hit = cache().get(CACHE_KEY);
    if (hit) {
      try { return JSON.parse(hit); } catch (e) { /* rebuild below */ }
    }
    var cfg = Db.config().values;
    var board = Board.build({
      invites: Db.readTable('Invites'), statuses: Db.readTable('Statuses'), judgeTypes: Db.readTable('JudgeTypes'),
      roster: roster, families: Db.readTable('Families'), recruitingStart: cfg.recruiting_start,
      today: Goals.todayIn(cfg.timezone || Goals.DEFAULT_TZ, new Date(authNow_())), timeZone: cfg.timezone
    });
    try { cache().put(CACHE_KEY, JSON.stringify(board), CACHE_SECONDS); } catch (e) { /* too big to cache: fine */ }
    return board;
  }

  function clubBoard(token) {
    var s = Auth.session(token);
    if (!s) return { ok: false, signedIn: false };
    // "Your place": the students this member may act for, and their family. Admins may act for every student, so
    // they just see the top of each list.
    var admin = s.me.role === 'admin';
    var mine = admin ? [] : Access.actorsFor(s.me, s.roster).map(function (a) { return String(a.id || '').trim(); });
    var out = Board.forViewer(built(s.roster), mine, admin ? '' : String(s.me.family_id || '').trim());
    out.ok = true;
    return out;
  }

  return { clubBoard: clubBoard };
})();

// Browser-callable entry point (google.script.run). Keep this list in sync with test/schema.test.js.
function clubBoard(token) { return publicCall_(function () { return BoardApi.clubBoard(token); }); }
