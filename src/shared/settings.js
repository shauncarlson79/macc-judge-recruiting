/**
 * Admin settings and lists: the checks behind src/server/admin-settings.js. Pure: works on rows already read from the
 * sheet. Runs in Apps Script (global `Settings`) and Node (require).
 *
 * Settings use the same rules the app reads them with (Schema.parseConfig), so a value saved here is never quietly
 * replaced by the default later. Timezone and sign-in length stay sheet-only (Owner's choice). List items and
 * milestones are never deleted, only retired: old invites still point at them.
 */
var Settings = (function () {
  'use strict';

  // Looked up when used, not when this file loads (Apps Script loads files alphabetically; see board.js).
  function schema() { return typeof Schema !== 'undefined' ? Schema : require('./schema.js'); }
  function acc() { return typeof Access !== 'undefined' ? Access : require('./access.js'); }

  var KEYS = ['club_short_name', 'club_full_name', 'lead_name', 'contact_email', 'lead_phone',
    'tournament_name', 'tournament_start', 'tournament_end', 'venue', 'slot_need', 'slot_target',
    'avg_slots_per_judge', 'ask_multiplier', 'judges_per_student_override', 'asks_per_student_override',
    'recruiting_start', 'tournament_url', 'judge_signup_url'];
  var OPTIONAL = ['avg_slots_per_judge', 'judges_per_student_override', 'asks_per_student_override', 'lead_phone'];
  var NAME_LIMIT = { club_short_name: 20, club_full_name: 100, lead_name: 60 };
  var LISTS = { JudgeTypes: 'jt', Relationships: 'rel', ContactMethods: 'cm', Statuses: 'st', OrgCategories: 'oc' };
  var STAGES = ['asked', 'interested', 'said_yes', 'registered', 'declined'];
  var MAX_TEXT = 200, MAX_LABEL = 60;

  function refuse(message) { return { ok: false, message: message }; }
  function trimmed(v) { return String(v == null ? '' : v).trim(); }
  // The app's one "in use" check, so these guards agree with what the invite and org forms offer.
  function isActive(r) { return acc().isActive(r); }
  // A field the caller left out keeps the stored value instead of resetting to TRUE.
  function flag(sent, row, stored) {
    if (sent === undefined && row) return trimmed(stored).toUpperCase() === 'FALSE' ? 'FALSE' : 'TRUE';
    return sent === false ? 'FALSE' : 'TRUE';
  }

  function realDate(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var p = v.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }

  /** Checks one setting against the rules the app reads it with. current: parsed values, for the date order checks. */
  function checkSetting(key, value, current) {
    if (KEYS.indexOf(key) < 0) return refuse('That setting can’t be changed here.');
    if (typeof value !== 'string' && typeof value !== 'number') return refuse('Please enter a value.');
    var v = trimmed(value);
    if (v === '' && OPTIONAL.indexOf(key) < 0) return refuse('This one can’t be blank.');
    if (v.length > MAX_TEXT) return refuse('Please keep it under ' + MAX_TEXT + ' characters.');
    if (/[<>]/.test(v)) return refuse('Please leave out < and >.');
    if (/[\u0000-\u001f\u007f]/.test(v) && NAME_LIMIT[key]) return refuse('Please keep it on one line.');
    if (v !== '' && schema().parseConfig([{ key: key, value: v }]).problems.indexOf(key) >= 0) {
      return refuse(/_url$/.test(key) ? 'Please enter a secure link (one that starts with https).' :
        key === 'lead_phone' ? 'Please enter a phone number (7 to 15 digits), or leave it blank to hide it.' :
        NAME_LIMIT[key] ? 'Please keep it to ' + NAME_LIMIT[key] + ' characters or fewer.' :
        /email/.test(key) ? 'Please enter a valid email address.' :
          /start|end/.test(key) ? 'Please enter a real date (YYYY-MM-DD).' : 'Please enter a valid number.');
    }
    if (/^(tournament_start|tournament_end|recruiting_start)$/.test(key)) {
      var next = {};
      Object.keys(current || {}).forEach(function (k) { next[k] = current[k]; });
      next[key] = v;
      if (next.tournament_end < next.tournament_start) return refuse('The tournament can’t end before it starts.');
      if (next.recruiting_start >= next.tournament_start) return refuse('Recruiting has to start before the tournament.');
    }
    return { ok: true, value: v };
  }

  /**
   * Checks a milestone: real date, a whole percent from 1 to 100 (stored as a fraction), and a short label. One in use
   * must also be one the public chart can draw (Stats.cleanMilestones): after recruiting starts and before the
   * tournament, on its own date, and with percents rising over time. A milestone can always be retired.
   * ctx: { rows: Milestones rows, recruiting_start, tournament_start }
   */
  function checkMilestone(m, ctx) {
    if (!m || typeof m !== 'object') return refuse('Something went wrong. Please try again.');
    ctx = ctx || {};
    var id = typeof m.id === 'string' ? m.id.trim() : '';
    var row = id ? (ctx.rows || []).filter(function (r) { return trimmed(r && r.id) === id; })[0] : null;
    var date = trimmed(m.date), label = trimmed(m.label), pct = Number(trimmed(m.pct));
    if (!realDate(date)) return refuse('Please enter a real date (YYYY-MM-DD).');
    if (!(Math.floor(pct) === pct && pct >= 1 && pct <= 100)) return refuse('Please enter a whole percent from 1 to 100.');
    if (!label || label.length > MAX_LABEL || /[<>]/.test(label)) return refuse('Please enter a short label (up to ' + MAX_LABEL + ' characters, no < or >).');
    var value = { date: date, pct: String(pct / 100), label: label, active: flag(m.active, row, row && (isActive(row) ? 'TRUE' : 'FALSE')) };
    if (value.active === 'TRUE') {
      if (!(date > trimmed(ctx.recruiting_start) && date < trimmed(ctx.tournament_start))) {
        return refuse('Please pick a date after recruiting starts (' + ctx.recruiting_start + ') and before the tournament (' + ctx.tournament_start + ').');
      }
      // Only rows the public chart draws (Stats.cleanMilestones): a mistyped date or one from an earlier season
      // is skipped there, so it mustn't block a new milestone here.
      var others = (ctx.rows || []).filter(function (r) {
        var d = trimmed(r && r.date), p = Number(r && r.pct);
        return trimmed(r && r.id) !== id && isActive(r) && realDate(d) && d > trimmed(ctx.recruiting_start) && d < trimmed(ctx.tournament_start) &&
          p > 0 && p <= 1;
      });
      if (others.some(function (r) { return trimmed(r.date) === date; })) return refuse('Another milestone in use is already on that date.');
      var bad = others.some(function (r) {
        var p = Math.round(Number(r.pct) * 100), d = trimmed(r.date);
        return (d < date && p >= pct) || (d > date && p <= pct);
      });
      if (bad) return refuse('Percents have to rise over time. Check the milestones before and after this date.');
    }
    return { ok: true, value: value };
  }

  function sorted(rows) {
    return rows.filter(function (r) { return trimmed(r && r.id); }).slice().sort(function (a, b) {
      return (Number(a.sort) || 0) - (Number(b.sort) || 0) || (trimmed(a.label) < trimmed(b.label) ? -1 : 1);
    });
  }

  /**
   * Checks adding or changing one list item. item: { id?, label, active, counts_toward_goal?, stage? (new statuses) }.
   * Returns { ok, value, id, isNew } with the row fields to write.
   */
  function checkItem(list, item, rows) {
    if (!Object.prototype.hasOwnProperty.call(LISTS, list)) return refuse('That list can’t be changed here.');
    if (!item || typeof item !== 'object') return refuse('Something went wrong. Please try again.');
    rows = sorted(rows || []);
    var id = typeof item.id === 'string' ? item.id.trim() : '';
    var row = id ? rows.filter(function (r) { return trimmed(r.id) === id; })[0] : null;
    if (id && !row) return refuse('That item wasn’t found. Please reload.');
    var label = trimmed(item.label);
    if (!label || label.length > MAX_LABEL || /[<>]/.test(label)) return refuse('Please enter a short name (up to ' + MAX_LABEL + ' characters, no < or >).');
    var clash = rows.some(function (r) { return trimmed(r.id) !== id && trimmed(r.label).toLowerCase() === label.toLowerCase(); });
    if (clash) return refuse('That name is already on the list.');
    var value = { label: label, active: flag(item.active, row, row && (isActive(row) ? 'TRUE' : 'FALSE')) };
    if (list === 'JudgeTypes') value.counts_toward_goal = flag(item.counts_toward_goal, row, row && row.counts_toward_goal);
    var stage = row ? trimmed(row.stage) : trimmed(item.stage);
    if (list === 'Statuses' && STAGES.indexOf(stage) < 0) return refuse('Please pick where it stands in the funnel.');
    if (value.active === 'FALSE' && (!row || isActive(row))) {
      var others = rows.filter(function (r) { return trimmed(r.id) !== id && isActive(r); });
      if (!others.length) return refuse('Each list needs at least one item in use.');
      if (list === 'Statuses' && !others.some(function (r) { return trimmed(r.stage) === stage; })) {
        return refuse('Each funnel stage needs at least one status in use.');
      }
    }
    if (row) return { ok: true, id: id, isNew: false, value: value };
    var slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
    var base = LISTS[list] + '-' + slug, newId = base;
    var taken = function (x) { return rows.some(function (r) { return trimmed(r.id) === x; }); };
    for (var n = 2; taken(newId); n++) newId = base + '-' + n;
    value.id = newId;
    value.sort = String(rows.reduce(function (m, r) { return Math.max(m, Number(r.sort) || 0); }, 0) + 1);
    if (list === 'Statuses') value.stage = stage;
    return { ok: true, id: newId, isNew: true, value: value };
  }

  /** Labels of retired items, by id, so old invites and organizations still show their names (forms offer active only). */
  function retiredLabels(lists) {
    var out = {};
    (lists || []).forEach(function (rows) {
      (rows || []).forEach(function (r) { var id = trimmed(r && r.id); if (id && !isActive(r)) out[id] = trimmed(r.label); });
    });
    return out;
  }

  /** New sort numbers (1, 2, 3, ...) for the whole list after moving one item up or down; [] if it can't move. */
  function moveItem(rows, id, dir) {
    var list = sorted(rows || []);
    var i = list.map(function (r) { return trimmed(r.id); }).indexOf(trimmed(id));
    var j = dir === 'up' ? i - 1 : dir === 'down' ? i + 1 : -1;
    if (i < 0 || j < 0 || j >= list.length) return [];
    var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    return list.map(function (r, k) { return { id: trimmed(r.id), sort: String(k + 1) }; });
  }

  return { KEYS: KEYS, LISTS: LISTS, STAGES: STAGES, checkSetting: checkSetting, checkMilestone: checkMilestone, checkItem: checkItem, moveItem: moveItem, sorted: sorted, retiredLabels: retiredLabels };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Settings;
}
