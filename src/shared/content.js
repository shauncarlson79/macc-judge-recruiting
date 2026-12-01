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

  /** The Guide for a signed-in member. A tab with no usable rows falls back to the starter rows. */
  function guide(scriptRows, resourceRows) {
    var s = scripts(scriptRows), r = resources(resourceRows);
    return { scripts: s.length ? s : scripts(library().scripts), resources: r.length ? r : resources(library().resources) };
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
    guide: guide
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Content;
}
