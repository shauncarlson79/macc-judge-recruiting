/**
 * First-run setup of a hub copied from the club template: the checks behind the sheet's "Judge Hub > Set up this hub"
 * screen (src/server/admin-setup.js, src/client/setup.html). Pure: no Apps Script services. Runs in Apps Script
 * (global `ClubSetup`) and Node (require).
 *
 * Every setting goes through Settings.checkSetting, the same rule the admin Settings screen uses, so a value saved here
 * is never quietly replaced by the default later. The club target starts equal to the slots needed and recruiting
 * starts today (both can be changed later in Admin home > Settings).
 */
var ClubSetup = (function () {
  'use strict';

  // Looked up when used, not when this file loads (Apps Script loads files alphabetically; see board.js).
  function settings() { return typeof Settings !== 'undefined' ? Settings : require('./settings.js'); }
  function goals() { return typeof Goals !== 'undefined' ? Goals : require('./goals.js'); }
  function access() { return typeof Access !== 'undefined' ? Access : require('./access.js'); }

  // US time zones only (Owner's choice, Dec 2026). id = the IANA name the sheet and Config use.
  var TIME_ZONES = [
    { id: 'America/New_York', label: 'Eastern' },
    { id: 'America/Chicago', label: 'Central' },
    { id: 'America/Denver', label: 'Mountain' },
    { id: 'America/Phoenix', label: 'Arizona' },
    { id: 'America/Los_Angeles', label: 'Pacific' },
    { id: 'America/Anchorage', label: 'Alaska' },
    { id: 'Pacific/Honolulu', label: 'Hawaii' }
  ];

  // The screen's fields, in the order its steps show them. step: where to send the person back to fix one.
  var FIELDS = [
    { key: 'club_short_name', step: 1 }, { key: 'club_full_name', step: 1 },
    { key: 'tournament_name', step: 2 }, { key: 'tournament_start', step: 2 }, { key: 'tournament_end', step: 2 },
    { key: 'venue', step: 2 }, { key: 'timezone', step: 2 }, { key: 'slot_need', step: 2 }, { key: 'judge_signup_url', step: 2 },
    { key: 'lead_name', step: 3 }, { key: 'contact_email', step: 3 }, { key: 'lead_phone', step: 3 },
    { key: 'first_name', step: 3 }, { key: 'last_name', step: 3 }
  ];
  var NAME_MAX = 40;

  function trimmed(v) { return String(v == null ? '' : v).trim(); }
  function fail(key, message) {
    var f = FIELDS.filter(function (x) { return x.key === key; })[0];
    return { ok: false, field: key, step: f ? f.step : 1, message: message };
  }
  function zoneLabel(id) {
    var z = TIME_ZONES.filter(function (t) { return t.id === id; })[0];
    return z ? z.label : '';
  }

  /**
   * Checks what the setup screen sent. input: the FIELDS keys as strings. ownerEmail: the sheet owner's Google email
   * (the first admin). now: a Date, for "recruiting starts today". previous: on a second run, the saved
   * { recruiting_start, slot_target }, which are kept as they are (no "after today" check then, so a club can still fix
   * its venue during the tournament).
   * Returns { ok: true, config: { key: value }, admin: { email, first_name, last_name, last_initial } }
   * or { ok: false, field, step, message }.
   */
  function check(input, ownerEmail, now, previous) {
    var e = input && typeof input === 'object' ? input : {};
    for (var i = 0; i < FIELDS.length; i++) {
      var v = e[FIELDS[i].key];
      if (v !== undefined && v !== null && typeof v !== 'string' && typeof v !== 'number') return fail(FIELDS[i].key, 'Please check this one.');
    }
    var tz = trimmed(e.timezone);
    if (!zoneLabel(tz)) return fail('timezone', 'Please pick your time zone.');
    var today = goals().todayIn(tz, now);
    var start = previous && previous.recruiting_start ? String(previous.recruiting_start) : today;
    var config = previous ? { timezone: tz } : { recruiting_start: today, timezone: tz };
    var keys = ['club_short_name', 'club_full_name', 'tournament_name', 'tournament_start', 'tournament_end', 'venue', 'slot_need',
      'judge_signup_url', 'lead_name', 'contact_email', 'lead_phone'];
    keys.forEach(function (k) { config[k] = trimmed(e[k]); });
    if (!previous && /^\d{4}-\d{2}-\d{2}$/.test(config.tournament_start) && config.tournament_start <= today) {
      return fail('tournament_start', 'Please pick a first day after today.');
    }
    // The date-order checks compare only values already checked, so a blank last day isn't blamed on the first day.
    var checked = { recruiting_start: start };
    for (var k = 0; k < keys.length; k++) {
      var c = settings().checkSetting(keys[k], config[keys[k]], checked);
      if (!c.ok) return fail(keys[k], c.message);
      config[keys[k]] = checked[keys[k]] = c.value;
    }
    if (!previous) config.slot_target = config.slot_need;

    var email = access().normalizeEmail(trimmed(ownerEmail));
    if (!email) return fail('first_name', 'Google didn’t share your email address. Please reload the sheet and try again.');
    var first = trimmed(e.first_name).replace(/\s+/g, ' '), last = trimmed(e.last_name).replace(/\s+/g, ' ');
    if (!first) return fail('first_name', 'Please enter your first name.');
    if (first.length > NAME_MAX || /[<>\u0000-\u001f\u007f]/.test(first)) return fail('first_name', 'Please keep it to 40 letters, on one line.');
    if (!last) return fail('last_name', 'Please enter your last name.');
    if (last.length > NAME_MAX || /[<>\u0000-\u001f\u007f]/.test(last)) return fail('last_name', 'Please keep it to 40 letters, on one line.');
    if (!/^[A-ZÀ-ɏ]$/i.test(last.charAt(0))) return fail('last_name', 'Last names start with a letter.');
    return { ok: true, config: config, admin: { email: email, first_name: first, last_name: last, last_initial: last.charAt(0).toUpperCase() } };
  }

  // A hub's shareable address as Manage deployments shows it (Web app URL): Google's own host, a deployment ID, /exec.
  // Workspace accounts get the /a/macros/<domain>/ form. Never the editors-only test address (/dev).
  var DOMAIN = '(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,63}'; // a real domain: no empty, '.' or '..' labels
  var HUB_URL_RE = new RegExp(/^https:\/\/script\.google\.com\//.source + '(?:a/macros/' + DOMAIN + '/|macros/)s/[A-Za-z0-9_-]{10,200}/exec$');

  /**
   * Checks an address pasted into Judge Hub > Open the hub. Google can't tell a copied sheet its own web address
   * (ScriptApp.getService().getUrl() gives one that opens nothing), so the owner pastes it once.
   * Returns { ok: true, url } or { ok: false, message }.
   */
  function hubUrl(value) {
    var url = typeof value === 'string' ? value.trim() : '';
    // Capitals in the scheme or host (a phone's autocapitalize) are fine, and so is a missing https:// in front (as the
    // box's example shows it): both become the lower-case address start the checks below expect.
    url = url.replace(/^(?:https:\/\/)?script\.google\.com\//i, function (m) {
      var p = m.toLowerCase();
      return p.indexOf('https:') === 0 ? p : 'https://' + p;
    });
    if (!url) return { ok: false, message: 'Paste your hub\u2019s Web app URL. It ends in /exec.' };
    if (/^https:\/\/script\.google\.com\/\S*\/dev$/.test(url)) {
      return { ok: false, message: 'That\u2019s the private test address (it ends in /dev). Copy the Web app URL from Manage deployments; it ends in /exec.' };
    }
    if (!HUB_URL_RE.test(url)) {
      return { ok: false, message: 'That isn\u2019t a hub address. Copy the Web app URL from Manage deployments: a script.google.com address that ends in /exec.' };
    }
    return { ok: true, url: url };
  }

  return { TIME_ZONES: TIME_ZONES, FIELDS: FIELDS, check: check, zoneLabel: zoneLabel, hubUrl: hubUrl };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ClubSetup;
}
