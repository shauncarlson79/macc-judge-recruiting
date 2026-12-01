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

  var TAGS = ['p', 'br', 'b', 'i', 'u', 'ul', 'ol', 'li', 'h4'];
  var RENAME = { strong: 'b', em: 'i' };
  // Dropped with everything inside them (same list as the browser's DROP_TAGS).
  var DROP = /<(script|style|template|iframe|object|noscript|svg|math|form)\b/g;
  var MAX = { title: 200, subject: 300, html: 20000, url: 500 };
  var MAX_RAW = MAX.html * 4; // anything longer is refused before cleaning, so cleaning stays quick
  var AUDIENCES = ['members', 'public'];

  function refuse(message) { return { ok: false, message: message }; }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  /**
   * Removes the dropped tags and everything inside them in one pass (no backtracking regex, so time grows with the
   * length of the text, not its square). An unclosed one drops the rest, as the browser would treat it.
   */
  function dropBlocked(s) {
    var lower = s.replace(/[A-Z]+/g, function (c) { return c.toLowerCase(); }); // same length as s, unlike toLowerCase()
    var out = '', pos = 0, m;
    DROP.lastIndex = 0;
    while ((m = DROP.exec(lower))) {
      out += s.slice(pos, m.index);
      var end = lower.indexOf('</' + m[1], DROP.lastIndex);
      var gt = end < 0 ? -1 : lower.indexOf('>', end);
      if (gt < 0) return out;
      pos = DROP.lastIndex = gt + 1;
    }
    return out + s.slice(pos);
  }

  /** Keeps only the allowed tags, with no attributes except an https href on links. */
  function cleanHtml(html) {
    return dropBlocked(String(html == null ? '' : html)).replace(/<[^>]*>?/g, function (tag) {
      var m = /^<\s*(\/?)\s*([a-z0-9]+)([^>]*)>$/i.exec(tag);
      if (!m) return '';
      var close = m[1], name = m[2].toLowerCase();
      name = RENAME[name] || name;
      if (name === 'br') return close ? '' : '<br>';
      if (TAGS.indexOf(name) >= 0) return '<' + close + name + '>';
      if (name === 'a') {
        if (close) return '</a>';
        // Read attributes one by one, so only an attribute named exactly href counts (not data-href), quoted either way.
        var re = /\s([a-z0-9:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi, a, href = '';
        while ((a = re.exec(m[3]))) {
          if (a[1].toLowerCase() === 'href') { href = trimmed(a[2] != null ? a[2] : a[3] != null ? a[3] : a[4]); break; }
        }
        return /^https:\/\/[^\s"'<>]+$/i.test(href) && href.length <= MAX.url ? '<a href="' + href + '">' : '<a>';
      }
      return '';
    });
  }

  /** True when the cleaned text has something besides tags and spaces. */
  function hasText(html) { return trimmed(html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ')) !== ''; }

  function find(rows, id) { return id ? (rows || []).filter(function (r) { return trimmed(r && r.id) === id; })[0] : null; }

  // "In use" the way the Guide reads it (src/shared/content.js): anything but FALSE, so a blank cell is in use.
  function live(r) { return content().isActive(r); }

  // A field the caller left out keeps the stored value.
  function flag(sent, row) {
    if (sent === undefined && row) return live(row) ? 'TRUE' : 'FALSE';
    return sent === false ? 'FALSE' : 'TRUE';
  }

  // With nothing in use, the Guide quietly goes back to the starter rows, so the last row in use can't be retired.
  function lastInUse(value, row, rows, id) {
    return value.active === 'FALSE' && row && live(row) && !(rows || []).some(function (r) { return trimmed(r && r.id) !== id && live(r); });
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
    var kind = content().kindOf(s.kind);
    if (content().KINDS.indexOf(kind) < 0) return refuse('Please pick what kind of script this is.');
    var title = trimmed(s.title), subject = trimmed(s.subject);
    if (!title || title.length > MAX.title) return refuse('Please enter a title (up to ' + MAX.title + ' characters).');
    if (subject.length > MAX.subject) return refuse('Please keep the subject under ' + MAX.subject + ' characters.');
    if (String(s.html == null ? '' : s.html).length > MAX_RAW) return refuse('That script is too long. Please shorten it.');
    var html = trimmed(cleanHtml(s.html));
    if (!hasText(html)) return refuse('Please enter the script.');
    if (html.length > MAX.html) return refuse('That script is too long. Please shorten it.');
    var value = { kind: kind, title: title, subject: subject, html: html, active: flag(s.active, row) };
    if (lastInUse(value, row, rows, id)) return refuse('Keep at least one script in use, or the Guide goes back to the starter scripts.');
    if (!row) { value.version = '1'; value.sort = nextSort(rows); return { ok: true, isNew: true, value: value }; }
    var changed = ['kind', 'title', 'subject', 'html'].some(function (k) {
      return (k === 'kind' ? content().kindOf(row.kind) : trimmed(row[k])) !== value[k];
    });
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
    if (lastInUse(value, row, rows, id)) return refuse('Keep at least one link in use, or the Guide goes back to the starter links.');
    if (!row) value.sort = nextSort(rows);
    return { ok: true, isNew: !row, value: value };
  }

  /** New sort numbers (1, 2, 3, ...) after moving one row up or down; [] if it can't move. */
  function moveRow(rows, id, dir) {
    // Same order as the Guide and the Library screen: by sort, ties keep sheet order.
    var list = (rows || []).filter(function (r) { return trimmed(r && r.id); }).slice().sort(function (a, b) {
      return (Number(a.sort) || 0) - (Number(b.sort) || 0);
    });
    var i = list.map(function (r) { return trimmed(r.id); }).indexOf(trimmed(id));
    var j = dir === 'up' ? i - 1 : dir === 'down' ? i + 1 : -1;
    if (i < 0 || j < 0 || j >= list.length) return [];
    var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    return list.map(function (r, k) { return { id: trimmed(r.id), sort: String(k + 1) }; });
  }

  /** Checks a member's own copy of a script: cleaned, not empty, not too long. */
  function checkCopy(html) {
    if (String(html == null ? '' : html).length > MAX_RAW) return refuse('Your version is too long. Please shorten it.');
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
