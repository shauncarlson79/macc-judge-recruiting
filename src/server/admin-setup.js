/**
 * First-run setup for a hub copied from the club template (a Google Sheet with this code bound to it). The sheet gets a
 * "Judge Hub" menu; "Set up this hub" opens a short screen (src/client/setup.html, checks in src/shared/club-setup.js)
 * that builds the tabs, saves the club's settings, adds the sheet's owner as the first admin, sets the time zone, and
 * turns on the daily judge refresh. No Cloud Shell needed.
 *
 * Who may run it: only the sheet's owner, signed in to Google in the sheet. Apps Script lets a browser call any top-level
 * function not ending in "_" (test/schema.test.js pins the list), so every function here that changes or reads anything
 * checks the owner on the server first. A visitor to the web app is never the owner here: the web app runs as the owner
 * for anonymous visitors and Google gives the script no email for them.
 *
 * Hubs set up the older way (a standalone Apps Script project with TRACKER_ID) have no sheet, so none of this runs
 * there: onOpen never fires, and every function refuses because there is no active spreadsheet.
 *
 * Browser-callable: onOpen, setupMenuOpen, setupMenuData, setupMenuSave, setupMenuUpdateTabs, setupMenuOpenHub,
 * setupMenuGuide, setupMenuHubUrl, setupMenuHubUrlSave.
 */
var SetupApi = (function () {
  'use strict';

  var MENU = 'Judge Hub';
  var START_TAB = 'Start here';
  var TRIGGER_FN = 'dailyRegisteredRefresh';
  var CACHES = ['public-stats:v1', 'club-board:v1'];
  var DONE_KEY = 'CLUB_SETUP_AT'; // Script Property: when the setup screen last finished (ISO time)
  // Script Property: the hub's address the owner pasted in Open the hub, as JSON { sheet, url }. Tied to this sheet's ID
  // because a copy of the sheet carries the script's properties, and the copy's hub has another address.
  var URL_KEY = 'HUB_URL';

  function trimmed(v) { return String(v == null ? '' : v).trim(); }
  function refuse(message) { return { ok: false, message: message }; }

  /** The bound sheet, or null (a standalone project, or the web app). */
  function boundSheet() {
    try { return SpreadsheetApp.getActiveSpreadsheet() || null; } catch (e) { return null; }
  }

  /**
   * { ss, email } when the person running this is the sheet's owner, else { error }. Fails closed: no sheet, no owner
   * (a shared drive), or no email for the caller all refuse.
   */
  function owner() {
    var ss = boundSheet();
    if (!ss) return { error: refuse('This works only in a hub copied from the club template, from its Judge Hub menu.') };
    var me = '', own = '';
    try { me = Access.normalizeEmail(Session.getActiveUser().getEmail()); } catch (e) { me = ''; }
    try { var o = ss.getOwner(); own = o ? Access.normalizeEmail(o.getEmail()) : ''; } catch (e2) { own = ''; }
    if (!me || !own || me !== own) return { error: refuse('Only the sheet’s owner can set up this hub. Ask them to open the sheet and use Judge Hub > Set up this hub.') };
    return { ss: ss, email: me };
  }

  /** Points the hub at this sheet (TRACKER_ID), so the web app and the trigger open it. A copy may carry the template's. */
  function useThisSheet(ss) {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('TRACKER_ID') !== ss.getId()) props.setProperty('TRACKER_ID', ss.getId());
  }

  /**
   * True once setup has finished in this sheet (not in the sheet a copy came from: its TRACKER_ID must be this one).
   * A second run keeps the settings setup doesn't ask about and shows every saved answer.
   */
  function setUpBefore(ss) {
    var props = PropertiesService.getScriptProperties();
    return !!props.getProperty(DONE_KEY) && props.getProperty('TRACKER_ID') === ss.getId();
  }

  function hasTab(ss, name) { return !!ss.getSheetByName(name); }

  /** The template's "Start here" tab, made once in a sheet that has neither it nor the hub's tabs. */
  function makeStartTab(ss) {
    if (hasTab(ss, START_TAB) || hasTab(ss, 'Roster')) return false;
    var sh = ss.insertSheet(START_TAB, 0);
    sh.getRange(1, 2).setValue('Start here').setFontSize(24).setFontWeight('bold').setFontColor('#16324f');
    sh.getRange(2, 2).setValue('Your own copy of the Judge Hub. Setup takes about 10 minutes, on a computer.').setFontColor('#16324f');
    var steps = [
      ['Click Judge Hub > Set up this hub in the menu above.', 'Answer a few questions about your club and tournament.'],
      ['Put the hub online.', 'The setup screen walks you through it at the end.'],
      ['Click Judge Hub > Open the hub and sign in.', 'Then add your families from Admin home > Club roster.']
    ];
    steps.forEach(function (s, i) {
      var row = 4 + i * 3;
      sh.getRange(row, 1).setValue(String(i + 1)).setFontWeight('bold').setBackground('#e9c46a').setHorizontalAlignment('center');
      sh.getRange(row, 2).setValue(s[0]).setFontSize(13).setFontColor('#16324f');
      sh.getRange(row + 1, 2).setValue(s[1]).setFontColor('#52657d');
    });
    sh.setColumnWidth(1, 36);
    sh.setColumnWidth(2, 620);
    return true;
  }

  /** The sheet's menu. Every item checks the owner when clicked, not here (onOpen runs before Google says who you are). */
  function buildMenu() {
    var ss = boundSheet();
    if (!ss) return;
    SpreadsheetApp.getUi().createMenu(MENU)
      .addItem('Set up this hub…', 'setupMenuOpen')
      .addItem('Open the hub', 'setupMenuOpenHub')
      .addSeparator()
      .addItem('Update tabs (after an update)', 'setupMenuUpdateTabs')
      .addItem('How to set up (guide)', 'setupMenuGuide')
      .addToUi();
    try { makeStartTab(ss); } catch (e) { /* a view-only copy: the menu still works */ }
  }

  function alert(message) {
    try { SpreadsheetApp.getUi().alert(message); } catch (e) { /* no sheet on screen: nothing to show it on */ }
  }

  function openDialog() {
    var who = owner();
    if (who.error) { alert(who.error.message); return; }
    var page = HtmlService.createHtmlOutputFromFile('client/setup').setWidth(600).setHeight(720);
    SpreadsheetApp.getUi().showModalDialog(page, 'Set up your Judge Hub');
  }

  /** What the screen starts with: the owner's email, the time zones, and any values already saved (a second run). */
  function data() {
    var who = owner();
    if (who.error) return who.error;
    var saved = {};
    // A first run starts blank (the starter values such as "Our club" are for the club to replace); a second run shows
    // every saved answer, including ones that happen to match a starter value (Central time, for example).
    if (setUpBefore(who.ss) && hasTab(who.ss, 'Config')) {
      var cfg = Schema.parseConfig(Db.readTable('Config')).values;
      ClubSetup.FIELDS.forEach(function (f) {
        if (cfg[f.key] !== undefined && cfg[f.key] !== null) saved[f.key] = String(cfg[f.key]);
      });
      // A missing Roster tab mustn't stop the screen from opening: saving it again rebuilds the tab.
      var me = hasTab(who.ss, 'Roster') ? Db.readTable('Roster').filter(function (r) { return Access.normalizeEmail(r.email) === who.email; })[0] : null;
      if (me) { saved.first_name = trimmed(me.first_name); saved.last_name = trimmed(me.last_name); }
    }
    return { ok: true, email: who.email, timeZones: ClubSetup.TIME_ZONES, saved: saved };
  }

  function saveConfig(config) {
    Object.keys(config).forEach(function (key) {
      if (!Db.update('Config', 'key', key, { value: config[key] }, { all: true })) Db.append('Config', { key: key, value: config[key], note: '' });
    });
  }

  /** Adds the owner as an active admin, or makes their existing row one. Returns true when a row was added. */
  function saveAdmin(admin) {
    var row = Db.readTable('Roster').filter(function (r) { return Access.normalizeEmail(r.email) === admin.email; })[0];
    var fields = { first_name: admin.first_name, last_name: admin.last_name, last_initial: admin.last_initial, role: 'admin', is_student: 'FALSE', active: 'TRUE' };
    if (row) { Db.update('Roster', 'id', trimmed(row.id), fields); return { id: trimmed(row.id), added: false }; }
    var id = 'r-' + Utilities.getUuid();
    fields.id = id;
    fields.email = admin.email;
    fields.family_id = '';
    fields.phone = '';
    Db.append('Roster', fields);
    return { id: id, added: true };
  }

  /**
   * The daily judge refresh, 5-6 AM in the club's time zone. Replaces an existing one, so a new time zone takes effect:
   * the new one is made first, so if Google refuses it the old one keeps running (and this throws for the warning).
   */
  function ensureTrigger(tz) {
    var old = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === TRIGGER_FN; });
    ScriptApp.newTrigger(TRIGGER_FN).timeBased().everyDays(1).atHour(5).inTimezone(tz).create();
    old.forEach(function (t) { ScriptApp.deleteTrigger(t); });
    return true;
  }

  /** A default tab left empty ("Sheet1") is removed; the hub never uses it. */
  function dropEmptyDefaultTab(ss) {
    var sh = ss.getSheetByName('Sheet1');
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  }

  function save(input) {
    var who = owner();
    if (who.error) return who.error;
    // A second run keeps "Recruiting starts" and the club target (setup doesn't ask about them; Settings changes them).
    var previous = null;
    if (setUpBefore(who.ss) && hasTab(who.ss, 'Config')) {
      var cfg = Schema.parseConfig(Db.readTable('Config')).values;
      previous = { recruiting_start: cfg.recruiting_start, slot_target: cfg.slot_target };
    }
    var c = ClubSetup.check(input, who.email, new Date(authNow_()), previous);
    if (!c.ok) return c;
    useThisSheet(who.ss);
    var props = PropertiesService.getScriptProperties();
    if (!props.getProperty('MAIL_MODE')) props.setProperty('MAIL_MODE', 'live'); // sign-in codes (src/server/email.js)
    var summary = runSetup_(); // takes the lock itself; safe to repeat
    var admin;
    Db.withLock(function () {
      saveConfig(c.config);
      admin = saveAdmin(c.admin);
      // First run only: the starter milestones move to fit this club's dates (left alone once the club changes them).
      var ms = previous ? null : ClubSetup.starterMilestones(Db.readTable('Milestones'), Schema.SEEDS.Milestones,
        c.config.recruiting_start, c.config.tournament_start);
      (ms || []).forEach(function (m) { Db.update('Milestones', 'id', m.id, { date: m.date, label: m.label }); });
      Db.append('AuditLog', { at: new Date(authNow_()).toISOString(), actor_id: admin.id, action: 'club_setup', table: 'Config', row_id: '',
        summary: 'setup screen: ' + Object.keys(c.config).length + ' settings' + (admin.added ? ', first admin added' : '') });
    });
    who.ss.setSpreadsheetTimeZone(c.config.timezone);
    try { dropEmptyDefaultTab(who.ss); } catch (e) { /* cosmetic */ }
    Db.clearConfigCache();
    CACHES.forEach(function (k) { CacheService.getScriptCache().remove(k); });
    var trigger = false;
    try { trigger = ensureTrigger(c.config.timezone); } catch (e3) { trigger = false; }
    props.setProperty(DONE_KEY, new Date(authNow_()).toISOString());
    return { ok: true, tabs: summary.tabsChecked, adminAdded: admin.added, timeZone: ClubSetup.zoneLabel(c.config.timezone), trigger: trigger };
  }

  function updateTabs() {
    var who = owner();
    if (who.error) { alert(who.error.message); return; }
    if (!hasTab(who.ss, 'Config')) { alert('Set up the hub first: Judge Hub > Set up this hub.'); return; }
    useThisSheet(who.ss);
    var s = runSetup_();
    alert(s.columnsAdded.length || s.tabsCreated.length
      ? 'Done. Added ' + s.tabsCreated.length + ' tab(s) and ' + s.columnsAdded.length + ' column(s). Nothing was deleted.'
      : 'Done. Every tab was already up to date.');
  }

  function esc(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /** A small dialog of plain-text paragraphs. */
  function textDialog(title, paragraphs, height) {
    var html = '<div style="font:16px/1.5 Arial,sans-serif;color:#16324f">' +
      paragraphs.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') +
      '</div>';
    SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(520).setHeight(height || 200), title);
  }

  /** The address saved for this sheet's hub, or ''. One saved in the sheet a copy came from doesn't count. */
  function savedUrl(ss) {
    var saved = null;
    try { saved = JSON.parse(PropertiesService.getScriptProperties().getProperty(URL_KEY) || 'null'); } catch (e) { saved = null; }
    if (!saved || saved.sheet !== ss.getId()) return '';
    var c = ClubSetup.hubUrl(saved.url);
    return c.ok ? c.url : '';
  }

  /** Judge Hub > Open the hub: the saved address, or a box to paste it once (src/client/open-hub.html). */
  function openHub() {
    var who = owner();
    if (who.error) { alert(who.error.message); return; }
    var page = HtmlService.createHtmlOutputFromFile('client/open-hub').setWidth(560).setHeight(560);
    SpreadsheetApp.getUi().showModalDialog(page, 'Open the hub');
  }

  /** The Open the hub box's first call: { ok, url } ('' until the owner pastes one). Owner only. */
  function hubUrlData() {
    var who = owner();
    if (who.error) return who.error;
    return { ok: true, url: savedUrl(who.ss) };
  }

  /** Saves the pasted address after the same check the box runs. Owner only. */
  function hubUrlSave(value) {
    var who = owner();
    if (who.error) return who.error;
    var c = ClubSetup.hubUrl(value);
    if (!c.ok) return c;
    PropertiesService.getScriptProperties().setProperty(URL_KEY, JSON.stringify({ sheet: who.ss.getId(), url: c.url }));
    return { ok: true, url: c.url };
  }

  function guide() {
    if (!boundSheet()) return refuse('This works only in a hub copied from the club template.');
    textDialog('How to set up', [
      '1. Click Judge Hub > Set up this hub and answer the questions. Only the sheet’s owner can do this.',
      '2. Put the hub online: Extensions > Apps Script, then Deploy > New deployment. Check it says Web app, ' +
        'Execute as: Me and Who has access: Anyone, then Deploy. Allow the permissions Google asks for, then copy the Web app URL.',
      '3. Click Judge Hub > Open the hub and paste that address (once). Sign in with your email, and add your families ' +
        'from Admin home > Club roster.',
      'After the hub gets an update, click Judge Hub > Update tabs once.'
    ], 400);
  }

  /** Runs a menu item; an unexpected error shows a plain message (or nothing, with no sheet on screen). */
  function menu(fn) {
    try { fn(); } catch (e) { alert('Something went wrong. Please reload the sheet and try again.'); }
  }

  return { menu: menu, buildMenu: buildMenu, openDialog: openDialog, data: data, save: save, updateTabs: updateTabs, openHub: openHub, hubUrlData: hubUrlData, hubUrlSave: hubUrlSave, guide: guide };
})();

/** Simple trigger: adds the Judge Hub menu when the sheet opens. Does nothing outside a sheet. */
function onOpen() { try { SetupApi.buildMenu(); } catch (e) { /* not in a sheet */ } }
// Menu items. Called from a browser instead, each refuses (no owner) or fails quietly (no sheet on screen).
function setupMenuOpen() { SetupApi.menu(SetupApi.openDialog); }
function setupMenuUpdateTabs() { SetupApi.menu(SetupApi.updateTabs); }
function setupMenuOpenHub() { SetupApi.menu(SetupApi.openHub); }
function setupMenuGuide() { SetupApi.menu(SetupApi.guide); }
// The setup screen's two calls (src/client/setup.html).
function setupMenuData() { return publicCall_(function () { return SetupApi.data(); }); }
function setupMenuSave(input) { return publicCall_(function () { return SetupApi.save(input); }); }
// The Open the hub box's two calls (src/client/open-hub.html).
function setupMenuHubUrl() { return publicCall_(function () { return SetupApi.hubUrlData(); }); }
function setupMenuHubUrlSave(url) { return publicCall_(function () { return SetupApi.hubUrlSave(url); }); }
