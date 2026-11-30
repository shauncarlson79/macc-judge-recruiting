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

/** Lightweight check the client and smoke tests can call. Returns no data. */
function health() {
  return { ok: true, version: APP_VERSION };
}
