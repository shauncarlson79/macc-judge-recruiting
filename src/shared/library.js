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
  // div is what an editable box adds for each new line in Chrome and Safari; it becomes a paragraph, so lines stay apart.
  var RENAME = { strong: 'b', em: 'i', div: 'p' };
  // Dropped with everything inside them (same list as the browser's DROP_TAGS).
  var DROP = ['script', 'style', 'template', 'iframe', 'object', 'noscript', 'svg', 'math', 'form'];
  // Of those, the ones a browser reads as raw text up to their own closing tag (they can't nest, and a '<' inside
  // them is just text).
  var RAW = ['script', 'style', 'iframe', 'noscript'];
  var MAX = { title: 200, subject: 300, html: 20000, url: 500 };
  var MAX_RAW = MAX.html * 4; // anything longer is refused before cleaning, so cleaning stays quick
  var AUDIENCES = ['members', 'public'];

  function refuse(message) { return { ok: false, message: message }; }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }

  // The cleaner reads the text once, left to right, with no pattern that can backtrack, so its time grows with the
  // length of the text and never with its square. Tag names are read exactly, so <svg-icon> isn't <svg> and
  // </form-footer> doesn't close <form>.
  function isSpace(c) { return c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f'; }
  function isNameChar(c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-'; }

  /** The tag between s[lt] ('<') and s[gt] ('>'): { close, name, attrs }, or null if it isn't a plain tag. */
  function readTag(s, lt, gt) {
    var j = lt + 1, close = '';
    if (s.charAt(j) === '/') { close = '/'; j++; }
    var start = j;
    while (j < gt && isNameChar(s.charAt(j))) j++;
    var name = s.slice(start, j).toLowerCase();
    if (!name || !(name.charAt(0) >= 'a' && name.charAt(0) <= 'z')) return null;
    if (j < gt && !isSpace(s.charAt(j)) && s.charAt(j) !== '/') return null; // e.g. <p:x> or <p"x>
    return { close: close, name: name, attrs: s.slice(j, gt) };
  }

  /** The value of the attribute named exactly href, read one attribute at a time; '' if none. */
  function hrefOf(attrs) {
    var i = 0, n = attrs.length;
    while (i < n) {
      while (i < n && (isSpace(attrs.charAt(i)) || attrs.charAt(i) === '/')) i++;
      var start = i;
      while (i < n && !isSpace(attrs.charAt(i)) && '/='.indexOf(attrs.charAt(i)) < 0) i++;
      var name = attrs.slice(start, i).toLowerCase(), value = '';
      if (!name) { i++; continue; }
      while (i < n && isSpace(attrs.charAt(i))) i++;
      if (attrs.charAt(i) === '=') {
        i++;
        while (i < n && isSpace(attrs.charAt(i))) i++;
        var q = attrs.charAt(i);
        if (q === '"' || q === "'") {
          var end = attrs.indexOf(q, i + 1);
          if (end < 0) end = n;
          value = attrs.slice(i + 1, end);
          i = end + 1;
        } else {
          start = i;
          while (i < n && !isSpace(attrs.charAt(i))) i++;
          value = attrs.slice(start, i);
        }
      }
      if (name === 'href') return trimmed(value);
    }
    return '';
  }

  /** The allowed form of one tag, or '' to drop it. */
  function keep(tag) {
    var name = RENAME[tag.name] || tag.name;
    if (name === 'br') return tag.close ? '' : '<br>';
    if (TAGS.indexOf(name) >= 0) return '<' + tag.close + name + '>';
    if (name !== 'a') return '';
    if (tag.close) return '</a>';
    var href = hrefOf(tag.attrs);
    return /^https:\/\/[^\s"'<>]+$/i.test(href) && href.length <= MAX.url ? '<a href="' + href + '">' : '<a>';
  }

  /**
   * Writes the cleaned text with clean paragraphs: a div or p starts a paragraph that's only written once it has
   * something in it (so wrapper boxes and blank spacer lines add nothing), paragraphs never nest, and lists and
   * headings close any open paragraph. When the text uses paragraphs at all, loose top-level text (like the first line
   * typed in a box, before the box's own divs) gets one too, so every line is spaced the same.
   */
  function paragraphs(wrapTop) {
    var out = '', open = false, pending = false, depth = 0;
    var needP = function () { return !open && (pending || (wrapTop && depth === 0)); };
    var openP = function () { out += '<p>'; open = true; pending = false; };
    var closeP = function () { if (open) { out += '</p>'; open = false; } };
    return {
      text: function (t) {
        if (!t) return;
        if (/\S/.test(t)) { if (needP()) openP(); out += t; }
        else if (!needP()) out += t; // spaces between blocks are dropped
      },
      tag: function (tag) {
        var name = RENAME[tag.name] || tag.name;
        if (name === 'p') { closeP(); pending = !tag.close; return; }
        if (name === 'ul' || name === 'ol' || name === 'li' || name === 'h4') {
          closeP();
          pending = false;
          out += '<' + tag.close + name + '>';
          depth = Math.max(0, depth + (tag.close ? -1 : 1));
          return;
        }
        var k = keep(tag);
        if (!k) return;
        if (name === 'br' && needP()) return; // a line break with nothing before it is just a spacer
        if (!tag.close && needP()) openP();
        out += k;
      },
      done: function () { closeP(); return out; }
    };
  }

  function isLetter(c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }

  /** A self-closing <svg/> or <math/>, which a browser treats as already closed. */
  function selfClosed(tag) { return (tag.name === 'svg' || tag.name === 'math') && trimmed(tag.attrs).slice(-1) === '/'; }

  /** Where the real closing tag </name ...> starts at or after `from` (not </namex>), or -1. Each search moves forward. */
  function closeAt(lower, name, from) {
    var pat = '</' + name, k = from;
    while ((k = lower.indexOf(pat, k)) >= 0) {
      var c = lower.charAt(k + pat.length);
      if (c === '' || c === '>' || c === '/' || isSpace(c)) return k;
      k += pat.length;
    }
    return -1;
  }

  /**
   * Where a tag that starts before `from` ends: the first '>' that isn't inside a quoted attribute value (a quote
   * only opens a value right after '=' and optional spaces, as in HTML), or -1. One forward scan.
   */
  function tagEnd(s, from) {
    var i = from, afterEq = false;
    while (i < s.length) {
      var c = s.charAt(i);
      if (c === '>') return i;
      if (c === '=') { afterEq = true; i++; continue; }
      if (afterEq && isSpace(c)) { i++; continue; }
      if (afterEq && (c === '"' || c === "'")) {
        var q = s.indexOf(c, i + 1);
        if (q < 0) return -1;
        i = q + 1;
      } else {
        i++;
      }
      afterEq = false;
    }
    return -1;
  }

  /** Just past the real closing tag of a raw-text element (script, style, ...) that opened before `from`, or -1. */
  function skipRaw(s, lower, name, from) {
    var end = closeAt(lower, name, from);
    var gt = end < 0 ? -1 : tagEnd(s, end + 1);
    return gt < 0 ? -1 : gt + 1;
  }

  /**
   * Keeps only the allowed tags, with no attributes except an https href on links. It reads the text like a browser
   * does, in one forward pass:
   * - a '<' that doesn't start a tag (as in "Takes < 3 hours") is kept as text (&lt;);
   * - comments (<!-- ... -->, which Word adds on paste) and other <! or <? markup are dropped whole;
   * - a tag ends at the first '>' outside its quoted attribute values (so title="a > b" doesn't end it);
   * - blocked elements (DROP) go with everything inside them: script, style, iframe and noscript skip straight to
   *   their real closing tag, also inside another blocked element (except svg and math, where a browser doesn't
   *   read them as raw text); the others nest, and a self-closing <svg/> or <math/> counts as closed;
   * - something left open (a blocked element, a comment, a tag with no '>') drops the rest, as the browser would.
   */
  function cleanHtml(html) {
    var s = String(html == null ? '' : html);
    var lower = s.replace(/[A-Z]+/g, function (c) { return c.toLowerCase(); }); // same length as s, unlike toLowerCase()
    var para = paragraphs(/<(div|p)[\s>\/]/i.test(s)), i = 0, inside = null, depth = 0;
    while (i < s.length) {
      var lt = s.indexOf('<', i);
      if (lt < 0) { if (!inside) para.text(s.slice(i)); break; }
      if (!inside) para.text(s.slice(i, lt));
      var next = s.charAt(lt + 1), end;
      if (s.substr(lt, 4) === '<!--') {
        end = s.indexOf('-->', lt + 4);
        if (end < 0) break;
        i = end + 3;
        continue;
      }
      if (next === '!' || next === '?') {
        end = s.indexOf('>', lt + 2);
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      if (!isLetter(next) && !(next === '/' && isLetter(s.charAt(lt + 2)))) {
        if (!inside) para.text('&lt;');
        i = lt + 1;
        continue;
      }
      var gt = tagEnd(s, lt + 1);
      if (gt < 0) break;
      i = gt + 1;
      var tag = readTag(s, lt, gt);
      if (!tag) continue;
      if (inside) {
        if (!tag.close && RAW.indexOf(tag.name) >= 0 && inside !== 'svg' && inside !== 'math') {
          i = skipRaw(s, lower, tag.name, i); // a "</form>" written inside a script doesn't end the form
          if (i < 0) break;
          continue;
        }
        if (tag.name === inside) {
          if (tag.close) depth--;
          else if (!selfClosed(tag)) depth++;
          if (depth === 0) inside = null;
        }
        continue;
      }
      if (DROP.indexOf(tag.name) >= 0) {
        if (tag.close || selfClosed(tag)) continue;
        if (RAW.indexOf(tag.name) >= 0) {
          i = skipRaw(s, lower, tag.name, i);
          if (i < 0) break;
          continue;
        }
        inside = tag.name;
        depth = 1;
        continue;
      }
      para.tag(tag);
    }
    return para.done();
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
