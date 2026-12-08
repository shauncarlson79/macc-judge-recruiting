/**
 * Club progress for signed-in members (src/shared/board.js): student and family standings by asks, by "said yes", and
 * by slots filled (from the NCFCA import's matches), the same by asks and "said yes" for the last 7 days, club asks
 * per week and over time, the club ask goal, and (admins only) every person's asks and slots. Counts and names only; never details of the people invited or signed up. The club-wide part is cached for 5 minutes; each viewer's own places
 * are added per request. With { full: true }, an admin gets every student (the big screen's competition leaderboard).
 *
 * Browser-callable: clubBoard (pinned by test/schema.test.js).
 */
var BoardApi = (function () {
  'use strict';

  var CACHE_KEY = 'club-board:v1'; // also cleared by admin-settings.js; a copy from before slots expires in 5 minutes
  var CACHE_SECONDS = 300;

  function cache() { return CacheService.getScriptCache(); }

  function built(roster) {
    var hit = cache().get(CACHE_KEY);
    if (hit) {
      // A copy saved before slots or the last-7-days lists existed, or one that still holds "said yes" counts (before
      // issue 59), is rebuilt at once, so no screen sees the old shape.
      try {
        var saved = JSON.parse(hit), has = function (k) { return Object.prototype.hasOwnProperty.call(saved, k); };
        if (saved && has('slots_ready') && has('recent') && has('asks_days') && !has('funnel')) return saved;
      } catch (e) { /* rebuild below */ }
    }
    var cfg = Db.config().values;
    var board = Board.build({
      invites: Db.readTable('Invites'), judgeTypes: Db.readTable('JudgeTypes'),
      roster: roster, families: Db.readTable('Families'), registered: Db.readTable('RegisteredJudges'),
      matches: Db.readTable('Matches'), recruitingStart: cfg.recruiting_start,
      today: Goals.todayIn(cfg.timezone || Goals.DEFAULT_TZ, new Date(authNow_())), timeZone: cfg.timezone
    });
    try { cache().put(CACHE_KEY, JSON.stringify(board), CACHE_SECONDS); } catch (e) { /* too big to cache: fine */ }
    return board;
  }

  function clubBoard(token, opts) {
    var s = Auth.session(token);
    if (!s) return { ok: false, signedIn: false };
    // "Your place": the students this member may act for, and their family. Admins may act for every student, so
    // they just see the top of each list.
    var admin = s.me.role === 'admin';
    var mine = admin ? [] : Access.actorsFor(s.me, s.roster).map(function (a) { return String(a.id || '').trim(); });
    var everyone = admin && Boolean(opts && opts.full === true); // only admins ever get the whole list
    var out = Board.forViewer(built(s.roster), mine, admin ? '' : String(s.me.family_id || '').trim(), everyone, admin);
    // The club ask goal (as on the hub); the stretch goal is this plus the asks parents logged (Owner, Dec 7 2026).
    try { out.ask_goal = InvitesApi.clubAskGoal(s.roster); } catch (e) { out.ask_goal = null; }
    out.ok = true;
    return out;
  }

  /** Every counted ask in the club (active students, judge types that count), from the cached board. */
  function totalAsks(roster) { return built(roster).total_asks; }

  return { clubBoard: clubBoard, totalAsks: totalAsks };
})();

// Browser-callable entry point (google.script.run). Keep this list in sync with test/schema.test.js.
function clubBoard(token, opts) { return publicCall_(function () { return BoardApi.clubBoard(token, opts); }); }
