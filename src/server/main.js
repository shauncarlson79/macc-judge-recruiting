/**
 * Web app entry points.
 *
 * The app runs as MoorheadJudges@ncfca.org ("Execute as: Me") with access
 * "Anyone". This skeleton only serves the placeholder page; sign-in, the
 * roster, and data access arrive in Phase 1. It never reads the tracker sheet.
 */
var APP_VERSION = '0.1.0';

/** Serves the single-page app shell. */
function doGet() {
  var page = HtmlService.createTemplateFromFile('client/index');
  page.version = APP_VERSION;
  return page.evaluate()
    .setTitle('MACC Judge Hub')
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
