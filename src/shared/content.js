/**
 * The members' Guide: scripts, email templates, prayer, social media policy, videos, and resources.
 * Pure: works on ScriptLibrary and Resources rows already read from the sheet. Contains no personal data.
 *
 * ScriptLibrary.html holds simple formatting only (p, br, b, i, u, ul, ol, li, h4, and https links). The browser
 * rebuilds just those tags (src/client/index.html, richText), so nothing pasted into the sheet can run as code, and
 * Copy reads that same rebuilt text, so what is copied always matches what is shown.
 * When a tab has no active rows, the club's starter rows (src/shared/guide-library.js) are shown instead.
 */
var Content = (function () {
  'use strict';

  /** ScriptLibrary kinds, in the order the Guide shows them. "script" and "template" are older names. */
  var KINDS = ['text', 'visit', 'email', 'prayer', 'social'];
  var OLD_KINDS = { script: 'text', template: 'email' };
  /** Resources categories, in the order the Guide shows them. */
  var CATEGORIES = ['video', 'printable', 'ncfca', 'link'];
  var MAX = { title: 200, subject: 300, html: 20000, url: 500 };

  /** The club's starter rows (src/shared/guide-library.js). Looked up when needed, so file load order doesn't matter. */
  function library() {
    if (typeof GuideLibrary !== 'undefined') return GuideLibrary;
    return typeof require === 'function' ? require('./guide-library.js') : { scripts: [], resources: [] }; // never crash
  }

  function text(v) { return String(v == null ? '' : v).trim(); }

  function isActive(r) { return r && text(r.active).toUpperCase() !== 'FALSE' && text(r.id) !== ''; }

  function bySort(a, b) { return (Number(a.sort) || 0) - (Number(b.sort) || 0); }

  function httpsUrl(v) {
    var s = text(v);
    return /^https:\/\/[^\s"'<>]+$/i.test(s) && s.length <= MAX.url ? s : '';
  }

  function scripts(rows) {
    return (rows || []).filter(isActive).map(function (r) {
      var kind = kindOf(r.kind);
      var html = String(r.html == null ? '' : r.html);
      if (KINDS.indexOf(kind) < 0 || !text(r.title) || !html.trim() || html.length > MAX.html) return null;
      return {
        id: text(r.id), kind: kind, title: text(r.title).slice(0, MAX.title), subject: text(r.subject).slice(0, MAX.subject),
        html: html, sort: r.sort, version: text(r.version) || '1'
      };
    }).filter(Boolean).sort(bySort);
  }

  function resources(rows) {
    return (rows || []).filter(isActive).map(function (r) {
      var url = httpsUrl(r.url);
      var category = text(r.category).toLowerCase();
      if (!url || !text(r.title) || CATEGORIES.indexOf(category) < 0) return null;
      return {
        id: text(r.id), title: text(r.title).slice(0, MAX.title), url: url, category: category,
        audience: text(r.audience).toLowerCase() === 'members' ? 'members' : 'public', sort: r.sort
      };
    }).filter(Boolean).sort(bySort);
  }

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
    'November', 'December'];

  /** [YYYY-MM-DD, year, month, day] for a real calendar date, or null (so a mistyped date never reads "undefined"). */
  function realDate(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(v));
    if (!m) return null;
    var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? m : null;
  }

  /**
   * "January 28 - 30, 2027", "January 30 - February 1, 2027", or "December 30, 2026 - January 1, 2027". An unreal start
   * gives '' ({dates} then shows as typed); an unreal end, or one before the start, gives the start day alone.
   */
  function dateRange(start, end) {
    var a = realDate(start), b = realDate(end);
    if (!a) return '';
    if (b && b[0] < a[0]) b = null;
    var day = function (m) { return MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]); };
    if (!b || b[0] === a[0]) return day(a) + ', ' + a[1];
    if (a[1] !== b[1]) return day(a) + ', ' + a[1] + ' - ' + day(b) + ', ' + b[1];
    return day(a) + ' - ' + (a[2] === b[2] ? Number(b[3]) : day(b)) + ', ' + b[1];
  }

  /**
   * The {placeholders} the Guide fills from Settings (Schema config values), for the starter rows and for rows an admin
   * typed into the sheet. {venue_name} is the venue up to its first comma ("Community Hall" from "Community Hall, 100 Main St").
   */
  function placeholders(cfg) {
    var c = cfg || {};
    var venue = text(c.venue);
    return {
      club: text(c.club_short_name), club_full: text(c.club_full_name), lead_name: text(c.lead_name),
      lead_email: text(c.contact_email), lead_phone: text(c.lead_phone), tournament: text(c.tournament_name),
      venue: venue, venue_name: text(venue.split(',')[0]), dates: dateRange(c.tournament_start, c.tournament_end),
      signup_link: httpsUrl(c.judge_signup_url), tournament_link: httpsUrl(c.tournament_url)
    };
  }

  function escapeHtml(v) {
    return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /**
   * Fills {placeholders} in one piece of text. html: true escapes the values for HTML. An unknown {word}, or one whose
   * setting is blank, is left as typed, so a mistake shows instead of vanishing.
   */
  function fill(value, values, html) {
    return String(value == null ? '' : value).replace(/\{([a-z_]+)\}/g, function (all, key) {
      if (!Object.prototype.hasOwnProperty.call(values, key) || !values[key]) return all;
      return html ? escapeHtml(values[key]) : values[key];
    });
  }

  function filled(rows, cfg, fields) {
    if (!cfg) return rows || [];
    var values = placeholders(cfg);
    return (rows || []).map(function (r) {
      var o = {};
      Object.keys(r || {}).forEach(function (k) { o[k] = r[k]; });
      fields.forEach(function (f) { if (o[f] != null) o[f] = fill(o[f], values, f === 'html'); });
      return o;
    });
  }

  /**
   * The Guide for a signed-in member. A tab with no usable rows falls back to the starter rows. cfg: the club's settings
   * (Schema config values), used to fill {placeholders}; left out, the text is shown as typed.
   */
  function guide(scriptRows, resourceRows, cfg) {
    var sFields = ['title', 'subject', 'html'], rFields = ['title', 'url'];
    var s = scripts(filled(scriptRows, cfg, sFields)), r = resources(filled(resourceRows, cfg, rFields));
    return {
      scripts: s.length ? s : scripts(filled(library().scripts, cfg, sFields)),
      resources: r.length ? r : resources(filled(library().resources, cfg, rFields))
    };
  }

  /** A kind as the Guide reads it: lowercased, with the older names mapped. */
  function kindOf(v) {
    var k = text(v).toLowerCase();
    return Object.prototype.hasOwnProperty.call(OLD_KINDS, k) ? OLD_KINDS[k] : k; // never a built-in like "constructor"
  }

  return {
    KINDS: KINDS,
    kindOf: kindOf,
    isActive: isActive,
    CATEGORIES: CATEGORIES,
    library: library,
    placeholders: placeholders,
    fill: fill,
    dateRange: dateRange,
    guide: guide
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Content;
}
