/**
 * Web app entry points.
 *
 * The app runs as the club's Google account ("Execute as: Me") with access
 * "Anyone". This skeleton only serves the placeholder page; sign-in, the
 * roster, and data access arrive in Phase 1. The page itself reads only the club's short name from Settings.
 */
var APP_VERSION = '1.0.0';

/**
 * What the page shows before any numbers load, from the cached Settings: the club's short name (title and header), the
 * tournament line under it, and the sign-up link. If the sheet can't be read, the page still opens with plain words.
 */
function pageSettings_() {
  var out = { club: '', tournament: '', when: '', signupUrl: 'https://ncfca.org/judge/' };
  try {
    var c = Db.config().values;
    var dates = Content.dateRange(c.tournament_start, c.tournament_end).replace(' - ', '\u2013');
    out.club = String(c.club_short_name || '').trim();
    out.tournament = String(c.tournament_name || '').trim();
    out.when = [dates, String(c.venue || '').trim()].filter(Boolean).join(' \u00b7 ');
    if (/^https:\/\//.test(c.judge_signup_url || '')) out.signupUrl = c.judge_signup_url;
  } catch (e) {
    // keep the plain words
  }
  return out;
}

/** Serves the single-page app shell. Every value goes through an escaping <?= ?> scriptlet. */
function doGet() {
  var page = HtmlService.createTemplateFromFile('client/index');
  var cfg = pageSettings_();
  var club = cfg.club;
  page.version = APP_VERSION;
  page.clubShort = club ? club + ' ' : ''; // e.g. "Lakeside " before "Judge Hub"
  page.tournament = cfg.tournament;
  page.tournamentWhen = cfg.when;
  page.signupUrl = cfg.signupUrl;
  return page.evaluate()
    .setTitle((club ? club + ' ' : '') + 'Judge Hub')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * The "How to use the hub" screen: fixed help words (client/help.html) and pictures (client/help-shots.html, JSON of
 * lowercase-hex JPEGs taken from the local preview's made-up people). Public on purpose: the sign-in help must open
 * before sign-in. Takes no input and never reads the tracker.
 */
function helpPage() {
  var shots = {};
  try {
    shots = JSON.parse(HtmlService.createHtmlOutputFromFile('client/help-shots').getContent());
  } catch (e) {
    shots = {}; // the words still work without pictures
  }
  return { ok: true, html: HtmlService.createHtmlOutputFromFile('client/help').getContent(), shots: shots };
}

/** Lightweight check the client and smoke tests can call. Returns no data. */
function health() {
  return { ok: true, version: APP_VERSION };
}
