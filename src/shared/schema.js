/**
 * The tracker's tabs, columns, and starter values. One definition used by setup(), the data helpers, and tests.
 * Matches docs/data-model.md. Runs in Apps Script (global `Schema`) and Node (require).
 *
 * Columns are only ever added at the end; setup() never deletes or reorders them, so existing data stays put.
 * Starter values contain no personal data.
 */
var Schema = (function () {
  'use strict';

  var TABLES = {
    Config: ['key', 'value', 'note'],
    Milestones: ['id', 'date', 'pct', 'label', 'active'],
    JudgeTypes: ['id', 'label', 'counts_toward_goal', 'sort', 'active'],
    Relationships: ['id', 'label', 'sort', 'active'],
    ContactMethods: ['id', 'label', 'sort', 'active'],
    Statuses: ['id', 'label', 'stage', 'sort', 'active'],
    OrgCategories: ['id', 'label', 'sort', 'active'],
    Resources: ['id', 'title', 'url', 'category', 'audience', 'sort', 'active'],
    Families: ['id', 'name', 'active'],
    Roster: ['id', 'email', 'first_name', 'last_initial', 'role', 'family_id', 'is_student', 'active', 'last_name', 'phone'],
    Sessions: ['token_hash', 'roster_id', 'created_at', 'expires_at', 'last_seen_at'],
    Invites: ['id', 'first_name', 'last_name', 'email', 'phone', 'judge_type_id', 'relationship_id', 'status_id',
      'credited_to_id', 'entered_by_id', 'finals_candidate', 'notes', 'created_at', 'updated_at'],
    Contacts: ['id', 'invite_id', 'method_id', 'contact_date', 'outcome', 'follow_up_date', 'entered_by_id', 'created_at'],
    Organizations: ['id', 'name', 'category_id', 'public_contact', 'claimed_by_id', 'status_id', 'notes', 'created_at', 'updated_at'],
    OrgContacts: ['id', 'org_id', 'method_id', 'contact_date', 'outcome', 'follow_up_date', 'entered_by_id', 'created_at'],
    Imports: ['id', 'imported_at', 'imported_by_id', 'row_count', 'matched', 'needs_review', 'unmatched'],
    RegisteredJudges: ['id', 'import_id', 'ncfca_key', 'first_name', 'last_name', 'email', 'phone', 'judge_type',
      'referred_by_text', 'slots', 'first_seen_date', 'judge_type_id', 'active', 'entered_by_id', 'updated_at'],
    Matches: ['registered_judge_id', 'invite_id', 'credited_to_id', 'method', 'decided_by_id', 'decided_at'],
    Snapshots: ['date', 'slots_filled', 'judges', 'asks', 'source'],
    ScriptLibrary: ['id', 'kind', 'title', 'subject', 'html', 'sort', 'version', 'active', 'updated_at'],
    UserScripts: ['roster_id', 'script_id', 'html', 'based_on_version', 'updated_at'],
    AuditLog: ['at', 'actor_id', 'action', 'table', 'row_id', 'summary']
  };

  function lookup(prefix, labels) {
    return labels.map(function (label, i) {
      var slug = String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      return { id: prefix + '-' + slug, label: label, sort: String(i + 1), active: 'TRUE' };
    });
  }

  var CONFIG_DEFAULTS = [
    ['club_short_name', 'MACC', 'Page title, header, sign-in email'],
    ['club_full_name', 'Moorhead Area Communicators Club', 'Sign-in email footer'],
    ['lead_name', 'Shaun Carlson', 'Judge recruitment lead: help page and scripts'],
    ['lead_phone', '701-446-8898', 'Public on the sign-in help; blank = not shown'],
    ['tournament_name', 'Moorhead, MN Qualifier', 'Shown on the public page'],
    ['tournament_start', '2027-01-28', 'YYYY-MM-DD'],
    ['tournament_end', '2027-01-30', 'YYYY-MM-DD'],
    ['venue', 'Salem Church, 1111 30th Ave S, Moorhead, MN 56560', ''],
    ['slot_need', '356', 'Community judge slots needed'],
    ['slot_target', '380', 'Club target'],
    ['avg_slots_per_judge', '', 'Blank = use the NCFCA-based recommendation'],
    ['ask_multiplier', '1.25', 'Asks per judge goal'],
    ['judges_per_student_override', '', 'Blank = calculated'],
    ['asks_per_student_override', '', 'Blank = calculated'],
    ['recruiting_start', '2026-11-01', 'Start of the burn-up charts (YYYY-MM-DD)'],
    ['tournament_url', 'https://ncfca.org/tournaments/moorhead-mn-qualifier/', 'Tournament page link (Scripts & emails)'],
    ['judge_signup_url', 'https://myplace.ncfca.org/set-judge-tournament/8a24785a-bcc8-46d5-bbc3-20280e5df119', 'NCFCA "Judge Tournament" link'],
    ['contact_email', 'MoorheadJudges@ncfca.org', 'Recruitment lead email: public contact and sign-in email reply-to'],
    ['session_days', '30', 'How long a sign-in lasts'],
    ['timezone', 'America/Chicago', '']
  ];

  var SEEDS = {
    Config: CONFIG_DEFAULTS.map(function (r) { return { key: r[0], value: r[1], note: r[2] }; }),
    Milestones: [
      { id: 'ms-30', date: '2026-12-25', pct: '0.3', label: '30% by Christmas', active: 'TRUE' },
      { id: 'ms-90', date: '2027-01-25', pct: '0.9', label: '90% by tournament week', active: 'TRUE' }
    ],
    JudgeTypes: lookup('jt', ['Community', 'Alumni competitor', 'Alumni parent', 'Current parent']).map(function (r) {
      r.counts_toward_goal = r.id === 'jt-current-parent' ? 'FALSE' : 'TRUE';
      return r;
    }),
    Relationships: lookup('rel', ['Family', 'Friend', 'Church', 'Neighbor', 'Teacher', 'Work', 'Other']),
    ContactMethods: lookup('cm', ['Phone call', 'Text', 'Email', 'In person', 'Social media']),
    Statuses: lookup('st', ['Asked', 'Interested', 'Said yes', 'Registered', 'Declined']).map(function (r) {
      r.stage = r.id.slice(3).replace(/-/g, '_');
      return r;
    }),
    OrgCategories: lookup('oc', ['Education', 'Clubs and organizations', 'Church and ministry', 'Government and media', 'Business', 'Financial'])
  };

  // Rules per numeric setting, matching what Goals and sign-in require. Optional ones may be blank (null).
  var NUMBER_RULES = {
    slot_need: { integer: true, min: 1 },
    slot_target: { integer: true, min: 1 },
    avg_slots_per_judge: { optional: true, positive: true },
    ask_multiplier: { positive: true },
    judges_per_student_override: { optional: true, integer: true, min: 0 },
    asks_per_student_override: { optional: true, integer: true, min: 0 },
    session_days: { integer: true, min: 1, max: 365 }
  };
  var DATE_KEYS = ['tournament_start', 'tournament_end', 'recruiting_start'];

  function numberOk(n, rule) {
    if (!isFinite(n)) return false;
    if (rule.integer && Math.floor(n) !== n) return false;
    if (rule.positive && !(n > 0)) return false;
    if (rule.min !== undefined && n < rule.min) return false;
    if (rule.max !== undefined && n > rule.max) return false;
    return true;
  }

  function realDate(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var p = v.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }

  function validTimeZone(v) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: v });
      return true;
    } catch (e) {
      return false;
    }
  }

  // A phone number as people type it: digits with spaces, dashes, dots, brackets or a leading +; 7 to 15 digits.
  function phoneOk(v) {
    var digits = v.replace(/\D/g, '').length;
    return /^\+?[0-9 ().-]+$/.test(v) && digits >= 7 && digits <= 15;
  }
  // One line of plain text: no < or >, and no line breaks or other control characters (these names go into the
  // sign-in email's subject and sender name, where a line break could break or add email headers).
  function plainLine(v) { return !/[<>\u0000-\u001f\u007f]/.test(v); }

  // Text settings that may be left blank on purpose: a saved blank stays blank (a missing row still gets the default).
  var OPTIONAL_TEXT = ['lead_phone'];

  // Text settings that are shown publicly or used in links get a format check.
  var TEXT_RULES = {
    judge_signup_url: function (v) { return /^https:\/\/[^\s"'<>]+$/.test(v); },
    tournament_url: function (v) { return /^https:\/\/[^\s"'<>]+$/.test(v); },
    contact_email: function (v) { return /^[^@\s"'<>]+@[^@\s"'<>]+\.[^@\s"'<>]+$/.test(v); },
    club_short_name: function (v) { return v.length <= 20 && plainLine(v); },
    club_full_name: function (v) { return v.length <= 100 && plainLine(v); },
    lead_name: function (v) { return v.length <= 60 && plainLine(v); },
    lead_phone: phoneOk,
    timezone: validTimeZone
  };

  /**
   * Turns Config rows into typed settings. Unknown keys are ignored; a bad or missing value falls back to the
   * starter default (optional numbers fall back to null), so one typo in the sheet can't break the app.
   * Returns { values, problems } where problems names the keys that fell back.
   */
  function parseConfig(rows) {
    var raw = {};
    (rows || []).forEach(function (r) { if (r && r.key) raw[String(r.key).trim()] = String(r.value == null ? '' : r.value).trim(); });
    var values = {};
    var problems = [];
    CONFIG_DEFAULTS.forEach(function (d) {
      var key = d[0];
      var fallback = d[1];
      var v = Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : fallback;
      var rule = NUMBER_RULES[key];
      if (rule) {
        if (v === '' && rule.optional) { values[key] = null; return; }
        var n = Number(v);
        if (v !== '' && numberOk(n, rule)) {
          values[key] = n;
        } else {
          problems.push(key);
          values[key] = fallback === '' ? null : Number(fallback);
        }
      } else if (DATE_KEYS.indexOf(key) >= 0) {
        if (realDate(v)) values[key] = v;
        else { problems.push(key); values[key] = fallback; }
      } else if (TEXT_RULES[key]) {
        if (v === '' && OPTIONAL_TEXT.indexOf(key) >= 0) values[key] = '';
        else if (v !== '' && TEXT_RULES[key](v)) values[key] = v;
        else { if (v !== '') problems.push(key); values[key] = fallback; }
      } else {
        values[key] = v === '' ? fallback : v;
      }
    });
    return { values: values, problems: problems };
  }

  return {
    TABLES: TABLES,
    ORDER: Object.keys(TABLES),
    SEEDS: SEEDS,
    parseConfig: parseConfig,
    headersFor: function (name) {
      if (!Object.prototype.hasOwnProperty.call(TABLES, name)) throw new Error('Unknown table: ' + name);
      return TABLES[name].slice();
    }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Schema;
}
