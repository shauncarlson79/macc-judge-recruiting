/**
 * The members' Guide: scripts, email templates, prayer, social media policy, videos, and resources.
 * Pure: works on ScriptLibrary and Resources rows already read from the sheet. Contains no personal data.
 *
 * ScriptLibrary.html holds simple formatting only (p, br, b, i, u, ul, ol, li, h4, and https links). The browser
 * rebuilds just those tags (src/client/index.html, richText), so nothing pasted into the sheet can run as code.
 * When a tab has no active rows, the starter rows below are shown so the Guide is never empty.
 */
var Content = (function () {
  'use strict';

  /** ScriptLibrary kinds, in the order the Guide shows them. "script" and "template" are older names. */
  var KINDS = ['text', 'visit', 'email', 'prayer', 'social'];
  var OLD_KINDS = { script: 'text', template: 'email' };
  /** Resources categories, in the order the Guide shows them. */
  var CATEGORIES = ['video', 'printable', 'ncfca', 'link'];
  var MAX = { title: 200, subject: 300, html: 20000, url: 500 };

  var SIGNUP = 'https://ncfca.org/tournaments/moorhead-mn-qualifier/';
  var LINKS = '<p><a href="' + SIGNUP + '">Moorhead Qualifier</a> <a href="https://ncfca.org/judge">NCFCA.org/judge</a></p>';

  // Starter rows, copied exactly from the club's "2027 Moorhead _ Text & Phone Invitation Scripts" doc and the
  // "Judge Invitation Videos" list. The full library arrives in Phase 1e-2 or is pasted into the sheet by an admin.
  var DEFAULT_SCRIPTS = [
    {
      id: 'sl-text-invite', kind: 'text', title: 'Text Message Template', subject: '', sort: '1', version: '1', active: 'TRUE',
      html: '<p>Hello! Our family is participating in a speech and debate competition in Moorhead at Salem Church from ' +
        'January 28 - 30, 2027. We need community volunteers to serve as judges. I think you would be an excellent person ' +
        'to provide feedback to the students. It takes about 3 hours for 1 round of speech or debate, and we have many ' +
        'time slots available. Would you consider judging a round of speech or debate for this event?</p>' + LINKS
    },
    {
      id: 'sl-text-follow-up', kind: 'text', title: 'Follow-Up Text Message', subject: '', sort: '2', version: '1', active: 'TRUE',
      html: '<p>Thank you for speaking with me earlier about our upcoming speech and debate competition in Moorhead at ' +
        'Salem Church from January 28 - 30, 2027.  I wanted to follow up to make sure you had the information about the ' +
        'tournament.  We really appreciate your considering joining us and serving as a community judge.  The link to ' +
        'sign up is below.</p>' + LINKS
    }
  ];

  var DEFAULT_RESOURCES = [
    ['res-video-sizzle', 'Two-Minute “sizzle reel”', 'https://youtu.be/wxBqqGrpOZY', 'video'],
    ['res-video-preview', 'Judge Experience Preview', 'https://youtu.be/ocRlhRJk9i0', 'video'],
    ['res-tournament', 'Moorhead, MN Qualifier (tournament page)', SIGNUP, 'ncfca'],
    ['res-judge', 'Volunteer as a Judge', 'https://ncfca.org/judge', 'ncfca'],
    ['res-protocols', 'Judge Protocols', 'https://ncfca.org/judge/judge-protocols/', 'ncfca'],
    ['res-speech-prep', 'Speech Judge Prep Information', 'https://ncfca.org/judge/speech/judge-prep/', 'ncfca'],
    ['res-debate-prep', 'Debate Judge Prep Information', 'https://ncfca.org/judge/debate/judge-prep/', 'ncfca'],
    ['res-registration', 'Judge Quick-Start Instructions', 'https://ncfca.org/judge/judge-registration/', 'ncfca'],
    ['res-mission', 'Mission, Values, and Beliefs', 'https://ncfca.org/policies/mission-values-beliefs', 'ncfca']
  ].map(function (r, i) {
    return { id: r[0], title: r[1], url: r[2], category: r[3], audience: 'public', sort: String(i + 1), active: 'TRUE' };
  });

  function text(v) { return String(v == null ? '' : v).trim(); }

  function isActive(r) { return r && text(r.active).toUpperCase() !== 'FALSE' && text(r.id) !== ''; }

  function bySort(a, b) { return (Number(a.sort) || 0) - (Number(b.sort) || 0); }

  function httpsUrl(v) {
    var s = text(v);
    return /^https:\/\/[^\s"'<>]+$/i.test(s) && s.length <= MAX.url ? s : '';
  }

  var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'', apos: '\'', nbsp: ' ' };
  // Tags the browser drops with everything inside them (src/client/index.html, DROP_TAGS); Copy drops them too.
  var BLOCKED = 'script|style|template|iframe|object|noscript|svg|math';
  var TAG = /<\/?[a-z][^>]*>/gi; // a real tag starts with a letter, so text like "< 3 hours" is left alone

  function decode(s) {
    return s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, function (m, e) { return ENTITIES[e]; })
      .replace(/&#(\d{1,6});/g, function (m, n) { return String.fromCharCode(Number(n) > 65535 ? 65533 : Number(n)); });
  }

  /**
   * Plain text of a script, for the Copy button. Mirrors what the Guide shows: blocked tags are dropped with their
   * contents, links keep only https addresses ("text (url)"), line breaks are kept, and list items are bulleted.
   */
  function toPlain(html) {
    var out = String(html == null ? '' : html)
      .replace(/<!--[\s\S]*?(-->|$)/g, '')
      .replace(new RegExp('<(' + BLOCKED + ')\\b[^>]*>[\\s\\S]*?</\\1\\s*>', 'gi'), '')
      .replace(new RegExp('<(' + BLOCKED + ')\\b[\\s\\S]*$', 'i'), '') // an unclosed blocked tag hides the rest
      .replace(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi, function (m, q, href, label) {
        var l = label.replace(TAG, '').trim(); // decoded with the rest of the text below
        var url = httpsUrl(decode(href));
        if (!url) return l;
        return l && decode(l) !== url ? l + ' (' + url + ')' : url;
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '• ')
      .replace(/<\/p\s*>/gi, '\n\n') // a blank line between paragraphs, as in an email
      .replace(/<\/(li|h4|ul|ol)\s*>/gi, '\n')
      .replace(TAG, '');
    return decode(out).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function scripts(rows) {
    return (rows || []).filter(isActive).map(function (r) {
      var kind = text(r.kind).toLowerCase();
      kind = OLD_KINDS[kind] || kind;
      var html = String(r.html == null ? '' : r.html);
      if (KINDS.indexOf(kind) < 0 || !text(r.title) || !html.trim() || html.length > MAX.html) return null;
      return {
        id: text(r.id), kind: kind, title: text(r.title).slice(0, MAX.title), subject: text(r.subject).slice(0, MAX.subject),
        html: html, text: toPlain(html), sort: r.sort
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
    return { scripts: s.length ? s : scripts(DEFAULT_SCRIPTS), resources: r.length ? r : resources(DEFAULT_RESOURCES) };
  }

  return {
    KINDS: KINDS,
    CATEGORIES: CATEGORIES,
    DEFAULT_SCRIPTS: DEFAULT_SCRIPTS,
    DEFAULT_RESOURCES: DEFAULT_RESOURCES,
    toPlain: toPlain,
    guide: guide
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Content;
}
