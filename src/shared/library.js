/**
 * The template library: checks behind admin edits to the Guide's scripts and links (src/server/admin-library.js) and
 * members' own copies (src/server/content.js). Pure: works on rows already read from the sheet. Runs in Apps Script
 * (global `Library`) and Node (require).
 *
 * Formatting is kept to the tags the Guide shows (p, br, b, i, u, ul, ol, li, h4, and https links), with no other
 * attributes. cleanHtml strips everything else before anything is saved; the browser still rebuilds only those tags
 * when it shows the text (src/client/index.html, richText), so the two filters back each other up.
 */
var Library = (function () {
  'use strict';

  // Looked up when used, not when this file loads (Apps Script loads files alphabetically; see board.js).
  function content() { return typeof Content !== 'undefined' ? Content : require('./content.js'); }
  function acc() { return typeof Access !== 'undefined' ? Access : require('./access.js'); }

  var TAGS = ['p', 'br', 'b', 'i', 'u', 'ul', 'ol', 'li', 'h4'];
  var RENAME = { strong: 'b', em: 'i' };
  // Dropped with everything inside them (same list as the browser's DROP_TAGS).
  var DROP = /<(script|style|template|iframe|object|noscript|svg|math|form)\b[\s\S]*?<\/\1\s*>/gi;
  var MAX = { title: 200, subject: 300, html: 20000, url: 500 };
  var AUDIENCES = ['members', 'public'];

  function refuse(message) { return { ok: false, message: message }; }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  /** Keeps only the allowed tags, with no attributes except an https href on links. */
  function cleanHtml(html) {
    return String(html == null ? '' : html).replace(DROP, '').replace(/<[^>]*>?/g, function (tag) {
      var m = /^<\s*(\/?)\s*([a-z0-9]+)([^>]*)>$/i.exec(tag);
      if (!m) return '';
      var close = m[1], name = m[2].toLowerCase();
      name = RENAME[name] || name;
      if (name === 'br') return close ? '' : '<br>';
      if (TAGS.indexOf(name) >= 0) return '<' + close + name + '>';
      if (name === 'a') {
        if (close) return '</a>';
        var href = /\bhref\s*=\s*"(https:\/\/[^\s"'<>]+)"/i.exec(m[3]);
        return href && href[1].length <= MAX.url ? '<a href="' + href[1] + '">' : '<a>';
      }
      return '';
    });
  }

  /** True when the cleaned text has something besides tags and spaces. */
  function hasText(html) { return trimmed(html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ')) !== ''; }

  function find(rows, id) { return id ? (rows || []).filter(function (r) { return trimmed(r && r.id) === id; })[0] : null; }

  // A field the caller left out keeps the stored value.
  function flag(sent, row) {
    if (sent === undefined && row) return acc().isActive(row) ? 'TRUE' : 'FALSE';
    return sent === false ? 'FALSE' : 'TRUE';
  }

  function nextSort(rows) {
    return String((rows || []).reduce(function (m, r) { return Math.max(m, Number(r && r.sort) || 0); }, 0) + 1);
  }

  /**
   * Checks adding or changing one Guide script. s: { id?, kind, title, subject, html, active }.
   * Returns { ok, isNew, value } with the fields to write; a change to the words bumps `version`.
   */
  function checkScript(s, rows) {
    if (!s || typeof s !== 'object') return refuse('Something went wrong. Please try again.');
    var id = typeof s.id === 'string' ? s.id.trim() : '';
    var row = find(rows, id);
    if (id && !row) return refuse('That script wasn’t found. Please reload.');
    var kind = trimmed(s.kind).toLowerCase();
    if (content().KINDS.indexOf(kind) < 0) return refuse('Please pick what kind of script this is.');
    var title = trimmed(s.title), subject = trimmed(s.subject);
    if (!title || title.length > MAX.title) return refuse('Please enter a title (up to ' + MAX.title + ' characters).');
    if (subject.length > MAX.subject) return refuse('Please keep the subject under ' + MAX.subject + ' characters.');
    var html = cleanHtml(s.html);
    if (!hasText(html)) return refuse('Please enter the script.');
    if (html.length > MAX.html) return refuse('That script is too long. Please shorten it.');
    var value = { kind: kind, title: title, subject: subject, html: html, active: flag(s.active, row) };
    if (!row) { value.version = '1'; value.sort = nextSort(rows); return { ok: true, isNew: true, value: value }; }
    var changed = ['kind', 'title', 'subject', 'html'].some(function (k) { return trimmed(row[k]) !== value[k]; });
    value.version = String((Number(row.version) || 1) + (changed ? 1 : 0));
    return { ok: true, isNew: false, value: value, changed: changed };
  }

  /** Checks adding or changing one Guide link. r: { id?, title, url, category, audience, active }. */
  function checkResource(r, rows) {
    if (!r || typeof r !== 'object') return refuse('Something went wrong. Please try again.');
    var id = typeof r.id === 'string' ? r.id.trim() : '';
    var row = find(rows, id);
    if (id && !row) return refuse('That link wasn’t found. Please reload.');
    var title = trimmed(r.title), url = trimmed(r.url), category = trimmed(r.category).toLowerCase();
    var audience = trimmed(r.audience).toLowerCase();
    if (!title || title.length > MAX.title || /[<>]/.test(title)) return refuse('Please enter a title (up to ' + MAX.title + ' characters, no < or >).');
    if (!/^https:\/\/[^\s"'<>]+$/i.test(url) || url.length > MAX.url) return refuse('Please enter a secure link (one that starts with https).');
    if (content().CATEGORIES.indexOf(category) < 0) return refuse('Please pick a category.');
    if (AUDIENCES.indexOf(audience) < 0) return refuse('Please pick who can see it.');
    var value = { title: title, url: url, category: category, audience: audience, active: flag(r.active, row) };
    if (!row) value.sort = nextSort(rows);
    return { ok: true, isNew: !row, value: value };
  }

  /** New sort numbers (1, 2, 3, ...) after moving one row up or down; [] if it can't move. */
  function moveRow(rows, id, dir) {
    var list = (rows || []).filter(function (r) { return trimmed(r && r.id); }).slice().sort(function (a, b) {
      return (Number(a.sort) || 0) - (Number(b.sort) || 0) || (trimmed(a.title) < trimmed(b.title) ? -1 : 1);
    });
    var i = list.map(function (r) { return trimmed(r.id); }).indexOf(trimmed(id));
    var j = dir === 'up' ? i - 1 : dir === 'down' ? i + 1 : -1;
    if (i < 0 || j < 0 || j >= list.length) return [];
    var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    return list.map(function (r, k) { return { id: trimmed(r.id), sort: String(k + 1) }; });
  }

  /** Checks a member's own copy of a script: cleaned, not empty, not too long. */
  function checkCopy(html) {
    var clean = cleanHtml(html);
    if (!hasText(clean)) return refuse('Your version is empty. To use the club’s version again, choose that instead.');
    if (clean.length > MAX.html) return refuse('Your version is too long. Please shorten it.');
    return { ok: true, value: clean };
  }

  return { cleanHtml: cleanHtml, checkScript: checkScript, checkResource: checkResource, moveRow: moveRow, checkCopy: checkCopy };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Library;
}
