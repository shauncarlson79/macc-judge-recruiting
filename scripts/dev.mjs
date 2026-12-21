// Local preview of the client pages with no Google services.
// Run `npm run dev`, then open http://localhost:8080
//
// The preview adds a fake google.script.run with made-up people so the sign-in screens can be tried:
// any email works, the code is always 123456, student@example.com has only one person to act for, and
// admin@example.com is an admin who can enter registered judges. Public numbers use made-up daily counts and the
// real math (src/shared/goals.js and stats.js); add ?empty to the address to see the page before any count,
// or ?activity to add recent made-up activity for the admins' "Activity by person" chart on Club progress.
// This fake exists only in the preview; it is never part of the Apps Script project.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.env.PORT) || 8080;
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// main.js doGet fills these from Settings.
const vars = { version: 'dev', clubShort: 'Lakeside ', tournament: 'Lakeside Qualifier', tournamentWhen: 'January 28\u201330, 2027 \u00b7 Community Hall',
  signupUrl: 'https://ncfca.org/judge/' };

const SHARED = ['src/shared/goals.js', 'src/shared/stats.js', 'src/shared/access.js', 'src/shared/invites.js', 'src/shared/content.js', 'src/shared/guide-library.js', 'src/shared/roster.js', 'src/shared/roster-import.js', 'src/shared/orgs.js', 'src/shared/board.js', 'src/shared/schema.js', 'src/shared/settings.js', 'src/shared/library.js', 'src/shared/judges.js'].map((f) => readFileSync(f, 'utf8')).join('\n');

// The help screen's words and pictures, as helpPage in src/server/main.js returns them ('<' escaped for the inline script).
const readOr = (f, fallback) => { try { return readFileSync(f, 'utf8'); } catch (e) { return fallback; } };
const HELP = JSON.stringify({ ok: true, html: readFileSync('src/client/help.html', 'utf8'), shots: JSON.parse(readOr('src/client/help-shots.html', '{}')) })
  .replace(/</g, '\\u003c');

const FAKE_SERVER = `
<script>
(function () {
  var TOKEN = 'a'.repeat(64);
  var ACTIVITY_IN_URL = /[?&]activity(?:[=&]|$)/.test(location.search); // read at load: the app tidies the address later
  var family = [
    { id: 'p1', first_name: 'Pat', last_initial: 'E', last_name: 'Evans', role: 'parent' },
    { id: 's1', first_name: 'Sam', last_initial: 'E', last_name: 'Evans', role: 'student' },
    { id: 's2', first_name: 'Sky', last_initial: 'E', last_name: 'Evans', role: 'student' }
  ];
  var solo = [{ id: 's9', first_name: 'Robin', last_initial: 'S', last_name: 'Smith', role: 'student' }];
  var adminPeople = [{ id: 'a1', first_name: 'Alex', last_initial: 'A', last_name: 'Admin', role: 'admin' }, family[0], family[1], family[2], solo[0]];
  var signedInAs = null;
  var rosterRows = [
    { id: 'a1', email: 'admin@example.com', first_name: 'Alex', last_name: 'Admin', last_initial: 'A', phone: '', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
    { id: 'p1', email: 'parent@example.com', first_name: 'Pat', last_name: 'Evans', last_initial: 'E', phone: '218-555-0100', role: 'parent', family_id: 'fam-1', is_student: 'FALSE', active: 'TRUE' },
    { id: 's1', email: '', first_name: 'Sam', last_name: 'Evans', last_initial: 'E', role: 'student', family_id: 'fam-1', is_student: 'TRUE', active: 'TRUE' },
    { id: 's2', email: '', first_name: 'Sky', last_name: 'Evans', last_initial: 'E', role: 'student', family_id: 'fam-1', is_student: 'TRUE', active: 'TRUE' },
    { id: 's9', email: 'student@example.com', first_name: 'Robin', last_name: 'Smith', last_initial: 'S', role: 'student', family_id: 'fam-2', is_student: 'TRUE', active: 'TRUE' },
    { id: 'p8', email: 'former@example.com', first_name: 'Fran', last_name: 'Frank', last_initial: 'F', role: 'parent', family_id: 'fam-2', is_student: 'FALSE', active: 'FALSE' },
    { id: 'p7', email: 'christopher.anderson@lakesidehomeschool.example.org', first_name: 'Christopher', last_name: 'Anderson', last_initial: 'A', role: 'parent', family_id: 'fam-2', is_student: 'FALSE', active: 'TRUE' },
    { id: 'p9', email: 'quinn@example.com', first_name: 'Quinn', last_initial: 'Q', role: 'parent', family_id: 'fam-3', is_student: 'FALSE', active: 'TRUE' }
  ];
  var rosterFamilies = [{ id: 'fam-1', name: 'Evans', active: 'TRUE' }, { id: 'fam-2', name: 'Smith', active: 'TRUE' }, { id: 'fam-3', name: 'Old', active: 'FALSE' }];
  // The admin may act for every active student and parent, as on the server (Access.actorsFor, with full last names); kept in step with roster saves.
  function syncAdminPeople() {
    var pub = function (r) { return { id: r.id, first_name: r.first_name, last_initial: r.last_initial, last_name: r.last_name || '', role: r.role }; };
    var list = [adminPeople[0]].concat(rosterRows.filter(function (r) {
      return r.active === 'TRUE' && ((r.is_student === 'TRUE' && r.role === 'student') || r.role === 'parent');
    }).map(pub));
    adminPeople.length = 0;
    list.forEach(function (p) { adminPeople.push(p); });
  }
  syncAdminPeople();
  // Organizations: the real rules from src/shared/orgs.js on made-up places (Grace Bible is claimed for Robin S.).
  var orgRows = [
    { id: 'org-1', name: 'Grace Bible Church', category_id: 'oc-church-and-ministry', public_contact: 'office@example.org', claimed_by_id: 's9', status_id: 'contacted', notes: 'Robin family notes', created_at: '', updated_at: '' },
    { id: 'org-2', name: 'Riverside Library', category_id: 'oc-education', public_contact: '', claimed_by_id: '', status_id: 'open', notes: '', created_at: '', updated_at: '' }
  ];
  var orgContacts = [];
  var orgCats = lk('oc', ['Education', 'Clubs and organizations', 'Church and ministry', 'Government and media', 'Business', 'Financial']);
  function orgMe() { return rosterRows.filter(function (r) { return r.id === signedInAs[0].id; })[0]; }
  function orgView() {
    return { ok: true, today: TODAY, recruiting_start: CONFIG.recruiting_start, categories: slim(orgCats), methods: slim(LOOKUPS.methods),
      retired_labels: Settings.retiredLabels([orgCats, LOOKUPS.methods]),
      statuses: Orgs.STATUSES, orgs: Orgs.list(orgRows, orgContacts, orgMe(), rosterRows) };
  }
  // A made-up club sheet for the roster import, in the club's column order.
  var PREVIEW_TEMPLATE = 'https://docs.google.com/?preview-template';
  var PREVIEW_SHEET = [RosterImport.HEADERS,
    ['Garcia', 'Maria', 'parent', 'maria@example.com', '218-555-0101', 'Garcia'],
    ['Garcia', 'Leo', 'student', '', '', 'Garcia'],
    ['Garcia', 'Ana', 'student', 'ana@example.com', '', 'Garcia'],
    ['Nguyen', 'Tran', 'parent', 'tran@example.com', '', 'Nguyen'],
    ['Nguyen', 'Kim', 'student', '', '', 'Nguyen'],
    ['Smith', 'Dana', 'parent', 'dana@example.com', '', 'Smith'],
    ['Smith', 'Jesse', 'student', '', '', 'Smith'],
    ['Evans', 'Lee', 'student', '', '', 'Evans'],
    ['Evans', 'Pat', 'parent', 'parent@example.com', '', 'Evans'],
    ['Evans', 'Sam', 'student', '', '', 'Evans'],
    ['Park', 'Jamie', 'parent', '', '', 'Park']];
  function previewImport(link, expected) {
    if (!signedInAs) return { ok: false, signedIn: false };
    if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can manage the roster.' };
    if (link === PREVIEW_TEMPLATE) return { ok: false, message: 'The sheet has column names but no people yet. Add one row per person under row 1.' };
    var id = RosterImport.sheetIdFrom(link);
    if (!id) return { ok: false, message: 'Paste the sheet\u2019s full link from your browser\u2019s address bar (it starts with https://docs.google.com/).' };
    if (/missing/.test(id)) return { ok: false, message: 'The hub can\u2019t open that sheet. If you made it yourself, share it (Viewer is enough) with the Google account that runs the hub (the one that owns the club\u2019s tracker sheet), then try again.' };
    var p = RosterImport.plan(PREVIEW_SHEET, rosterRows, rosterFamilies, signedInAs[0].id);
    if (!p.ok) return p;
    if (expected === null) {
      return { ok: true, sheetName: 'Club roster 2027', rows: p.rows, check: RosterImport.fingerprint(p), skipped: p.skipped, problems: p.problems, newFamilies: p.newFamilies,
        add: p.add.map(function (a) { return { row: a.row, first_name: a.value.first_name, last_name: a.value.last_name, role: a.value.role, email: a.value.email, phone: a.value.phone, family: a.family, newFamily: a.newFamily }; }) };
    }
    if (!p.add.length) return { ok: false, message: 'Nobody new to add.' };
    if (RosterImport.fingerprint(p) !== expected) return { ok: false, message: 'The sheet or the roster changed since you checked it. Please press Check the sheet again.' };
    var made = Object.create(null);
    p.add.forEach(function (a) {
      if (a.newFamily && !made[a.familyKey]) { made[a.familyKey] = 'fam-' + (rosterFamilies.length + 1); rosterFamilies.push({ id: made[a.familyKey], name: a.family, active: 'TRUE' }); }
      var v = a.value;
      v.id = 'r' + (rosterRows.length + 1);
      v.family_id = a.newFamily ? made[a.familyKey] : a.familyKey;
      rosterRows.push(v);
    });
    syncAdminPeople();
    var out = rosterView();
    out.imported = { added: p.add.length, newFamilies: Object.keys(made).length, skipped: p.skipped, problems: p.problems };
    return out;
  }
  function rosterView() {
    return {
      ok: true, me: signedInAs[0].id, roles: Roster.ROLES,
      families: rosterFamilies.filter(function (f) { return f.active === 'TRUE'; }).map(function (f) { return { id: f.id, name: f.name }; }).sort(function (a, b) { return a.name < b.name ? -1 : 1; }),
      people: rosterRows.map(function (r) {
        return { id: r.id, first_name: r.first_name, last_name: r.last_name || '', last_initial: r.last_initial, phone: r.phone || '', email: r.email, role: r.role,
          family_id: r.family_id, is_student: r.is_student === 'TRUE', active: r.active === 'TRUE' };
      })
    };
  }
  var CONFIG = {
    tournament_name: 'Lakeside Qualifier', tournament_start: '2027-01-28', tournament_end: '2027-01-30',
    venue: 'Community Hall', slot_need: 356, slot_target: 380, ask_multiplier: 1.25, recruiting_start: '2026-11-01',
    tournament_url: 'https://ncfca.org/tournaments/',
    judge_signup_url: 'https://ncfca.org/judge/',
    contact_email: 'judges@lakeside.example.org', club_short_name: 'Lakeside', club_full_name: 'Lakeside Speech and Debate Club',
    lead_name: 'Jordan Avery', lead_phone: '555-010-0199'
  };
  var MILESTONES = [
    { date: '2026-12-25', pct: '0.3', label: '30% by Christmas', active: 'TRUE' },
    { date: '2027-01-25', pct: '0.9', label: '90% by tournament week', active: 'TRUE' }
  ];
  var TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  var snaps = [];
  // Registered judges: the real rules from src/shared/judges.js on made-up judges (two not assigned yet).
  var judgeRows = [
    { id: 'pj1', first_seen_date: '2026-11-06', first_name: 'Ada', last_name: 'Lovelace', judge_type_id: 'jt-community', judge_type: 'Community', email: 'ada@example.com', phone: '', slots: '6', active: 'TRUE' },
    { id: 'pj2', first_seen_date: '2026-11-14', first_name: 'Alan', last_name: 'Turing', judge_type_id: 'jt-community', judge_type: 'Community', email: '', phone: '218-555-0111', slots: '4', active: 'TRUE' },
    { id: 'pj3', first_seen_date: '2026-11-20', first_name: 'Grace', last_name: 'Hopper', judge_type_id: '', judge_type: 'Alumni parent', /* saved before the id column existed */ email: '', phone: '', slots: '3', active: 'TRUE' },
    { id: 'pj4', first_seen_date: '2026-11-27', first_name: 'Katherine', last_name: 'Johnson', judge_type_id: '', judge_type: 'Martian', /* a name typed into the sheet */ email: 'kj@example.com', phone: '', slots: '2', active: 'TRUE' },
    { id: 'pj5', first_seen_date: '2026-12-02', first_name: 'Edsger', last_name: 'Dijkstra', judge_type_id: 'jt-alumni-parent', judge_type: 'Alumni parent', email: '', phone: '', slots: '5', active: 'TRUE' },
    { id: 'pj6', first_seen_date: '2026-12-04', first_name: 'Barbara', last_name: 'Liskov', judge_type_id: 'jt-community', judge_type: 'Community', /* registered, no slots yet */ email: '', phone: '', slots: '0', active: 'TRUE' }
  ];
  var judgeMatches = [{ registered_judge_id: 'pj1', credited_to_id: 's9' }, { registered_judge_id: 'pj2', credited_to_id: 's1' },
    { registered_judge_id: 'pj3', credited_to_id: 's9' }, { registered_judge_id: 'pj6', credited_to_id: 's1' }];
  function judgesView() {
    return { ok: true, judges: Judges.list(judgeRows, judgeMatches, rosterRows, LOOKUPS.judgeTypes),
      judge_types: slim(LOOKUPS.judgeTypes).map(function (t) { return { id: t.id, label: t.label }; }),
      people: Judges.referrers(rosterRows).map(function (p) { return { id: p.id, name: p.name, role: p.role }; }), totals: Judges.totals(judgeRows), today: TODAY,
      refreshed_at: refreshedAt, review: reviewView() };
  }
  var refreshedAt = '';
  var kept = {}; // "Keep as is" choices, as the server keeps them in Script Properties
  function reviewView() {
    var names = {};
    rosterRows.forEach(function (r) { names[r.id] = Judges.fullName(r); });
    return Judges.reviewItems(judgeRows, judgeMatches, invites, rosterRows, kept).map(function (it) {
      return { judge_id: it.judge_id, kind: it.kind, key: it.key, asks: it.invite_ids.map(function (iid) {
        var r = invites.filter(function (x) { return x.id === iid; })[0];
        return { invite_id: iid, first_name: r.first_name, last_name: r.last_name, email: r.email || '', phone: r.phone || '', credited_to_id: r.credited_to_id, credited_to: names[r.credited_to_id] || '' };
      }) };
    });
  }
  // The daily refresh (src/shared/judges.js refreshPlan, applied as src/server/admin-judges.js does): marks asks Registered
  // and links or credits judges. Returns the invite ids marked.
  function applyRefresh(only) {
    var plan = Judges.refreshPlan(judgeRows, judgeMatches, invites, rosterRows, only, kept);
    var marked = [];
    plan.marks.forEach(function (iid) {
      var row = invites.filter(function (r) { return r.id === iid; })[0];
      if (row && row.status_id !== 'st-registered') { row.status_id = 'st-registered'; marked.push(iid); }
    });
    plan.links.forEach(function (l) {
      var m = judgeMatches.filter(function (x) { return x.registered_judge_id === l.judge_id; })[0];
      if (!m) { m = { registered_judge_id: l.judge_id }; judgeMatches.push(m); }
      m.invite_id = l.invite_id;
      if (l.auto) { m.credited_to_id = l.credited_to_id; m.method = 'auto'; }
    });
    return { marked: marked, linked: plan.links.length, credited: plan.links.filter(function (l) { return l.auto; }).length };
  }
  function setJudgeRef(id, ref) {
    judgeMatches = judgeMatches.filter(function (m) { return m.registered_judge_id !== id; }).concat([{ registered_judge_id: id, credited_to_id: ref }]);
  }
  function judgesChanged() {
    var t = Judges.totals(judgeRows);
    snaps = snaps.filter(function (r) { return r.date !== TODAY; }).concat([{ date: TODAY, slots_filled: String(t.slots), judges: String(t.judges) }]);
    return JSON.parse(JSON.stringify(judgesView()));
  }
  function isAdminNow(token) { return token === TOKEN && signedInAs && signedInAs[0].role === 'admin'; }
  if (!/[?&]empty/.test(location.search)) {
    for (var day = 2, total = 0; ; day += 3) {
      var d = new Date(Date.UTC(2026, 10, day)).toISOString().slice(0, 10);
      if (d > TODAY) break;
      total += 4 + (day * 7) % 9;
      snaps.push({ date: d, slots_filled: String(total), judges: String(Math.round(total / 2.4)) });
    }
  }
  // Invites: the real rules from src/shared/invites.js with made-up lookups. Grace Hopper was already invited by
  // another family, so logging her shows the duplicate warning.
  function lk(prefix, labels, stages) {
    return labels.map(function (l, i) {
      var r = { id: prefix + '-' + l.toLowerCase().replace(/[^a-z]+/g, '-'), label: l, sort: String(i + 1), active: 'TRUE' };
      if (stages) r.stage = stages[i];
      return r;
    });
  }
  var LOOKUPS = {
    judgeTypes: lk('jt', ['Community', 'Alumni competitor', 'Alumni parent', 'Current parent']).map(function (t) {
      t.counts_toward_goal = t.id === 'jt-current-parent' ? 'FALSE' : 'TRUE';
      return t;
    }),
    relationships: lk('rel', ['Family', 'Friend', 'Church', 'Neighbor', 'Teacher', 'Work', 'Other']),
    methods: lk('cm', ['Phone call', 'Text', 'Email', 'In person', 'Social media']),
    statuses: lk('st', ['Asked', 'Interested', 'Said yes', 'Registered', 'Declined'], ['asked', 'interested', 'said_yes', 'registered', 'declined'])
  };
  var invites = [{ id: 'inv-0', first_name: 'Grace', last_name: 'Hopper', email: '', phone: '', status_id: 'st-asked',
    credited_to_id: 'other', created_at: '2026-11-20T12:00:00Z' }];
  var contacts = [{ invite_id: 'inv-0', contact_date: '2026-11-20' }];
  function slim(rows) {
    return Settings.sorted(rows).filter(function (r) { return r.active === 'TRUE'; }).map(function (r) { var o = { id: r.id, label: r.label }; if (r.stage) o.stage = r.stage; return o; });
  }
  // Admin settings: the real rules from src/shared/settings.js on the preview's settings, milestones and lists.
  var MS_IDS = ['ms-30', 'ms-90'];
  MILESTONES.forEach(function (m, i) { m.id = MS_IDS[i]; });
  var SET_LISTS = { JudgeTypes: LOOKUPS.judgeTypes, Relationships: LOOKUPS.relationships, ContactMethods: LOOKUPS.methods, Statuses: LOOKUPS.statuses, OrgCategories: orgCats };
  function settingsView() {
    var lists = {};
    Object.keys(SET_LISTS).forEach(function (name) {
      lists[name] = Settings.sorted(SET_LISTS[name]).map(function (r) {
        var o = { id: r.id, label: r.label, active: r.active === 'TRUE' };
        if (name === 'JudgeTypes') o.counts_toward_goal = r.counts_toward_goal !== 'FALSE';
        if (name === 'Statuses') o.stage = r.stage;
        return o;
      });
    });
    return {
      ok: true, problems: [], stages: Settings.STAGES, lists: lists,
      settings: Settings.KEYS.map(function (k) { return { key: k, value: CONFIG[k] == null ? '' : String(CONFIG[k]), note: '' }; }),
      milestones: MILESTONES.map(function (m) { return { id: m.id, date: m.date, pct: Math.round(Number(m.pct) * 100), label: m.label, active: m.active === 'TRUE' }; }),
      calculated: settingsCalculated()
    };
  }
  // The same goal math as InvitesApi.studentGoals, from the preview's made-up roster.
  function settingsCalculated() {
    var students = rosterRows.filter(function (r) { return r.is_student === 'TRUE' && r.active === 'TRUE'; });
    var fams = {};
    students.forEach(function (r) { if (r.family_id) fams[r.family_id] = true; });
    var avg = CONFIG.avg_slots_per_judge || Goals.recommendSlotsPerJudge({ slotTarget: CONFIG.slot_target, families: Object.keys(fams).length }).recommended;
    var g = Goals.computeGoals({ slotTarget: CONFIG.slot_target, avgSlotsPerJudge: avg, activeStudents: students.length, askMultiplier: CONFIG.ask_multiplier,
      judgesPerStudentOverride: CONFIG.judges_per_student_override === '' ? null : CONFIG.judges_per_student_override,
      asksPerStudentOverride: CONFIG.asks_per_student_override === '' ? null : CONFIG.asks_per_student_override });
    return { avg_slots_per_judge: avg, judges_per_student_override: g.judgesPerStudent, asks_per_student_override: g.asksPerStudent };
  }
  function settingsApply(c) {
    if (c.kind === 'setting') {
      var v = Settings.checkSetting(c.key, c.value, CONFIG);
      if (!v.ok) return v;
      CONFIG[c.key] = /^(slot_|avg_|ask_|judges_|asks_)/.test(c.key) && v.value !== '' ? Number(v.value) : v.value;
      return { ok: true, id: c.key };
    }
    if (c.kind === 'milestone') {
      var m = Settings.checkMilestone(c, { rows: MILESTONES, recruiting_start: CONFIG.recruiting_start, tournament_start: CONFIG.tournament_start });
      if (!m.ok) return m;
      var row = MILESTONES.filter(function (x) { return x.id === c.id; })[0];
      if (c.id && !row) return { ok: false, message: 'That milestone wasn\u2019t found. Please reload.' };
      if (!row) { row = { id: 'ms-' + (MILESTONES.length + 1) }; MILESTONES.push(row); }
      Object.keys(m.value).forEach(function (k) { row[k] = m.value[k]; });
      return { ok: true, id: row.id };
    }
    var rows = SET_LISTS[c.list];
    if (!rows) return { ok: false, message: 'That list can\u2019t be changed here.' };
    if (c.kind === 'move') {
      var order = Settings.moveItem(rows, c.id, c.dir);
      if (!order.length) return { ok: false, message: 'That item can\u2019t move that way.' };
      order.forEach(function (o) { rows.filter(function (r) { return r.id === o.id; })[0].sort = o.sort; });
      return { ok: true, id: c.id };
    }
    var it = Settings.checkItem(c.list, c, rows);
    if (!it.ok) return it;
    var target = it.isNew ? {} : rows.filter(function (r) { return r.id === it.id; })[0];
    if (it.isNew) rows.push(target);
    Object.keys(it.value).forEach(function (k) { target[k] = it.value[k]; });
    return { ok: true, id: it.id };
  }
  var lib = { ScriptLibrary: [], Resources: [] };
  var myCopies = {};
  function guideNow() {
    if (lib.ScriptLibrary.length || lib.Resources.length) return Content.guide(lib.ScriptLibrary, lib.Resources, CONFIG);
    return handlers.sampleGuide().guide;
  }
  function libRows(table) { return lib[table].length ? lib[table] : (table === 'ScriptLibrary' ? GuideLibrary.scripts : GuideLibrary.resources); }
  function libSeed(table) { if (!lib[table].length) lib[table] = libRows(table).map(function (r) { return Object.assign({}, r); }); }
  function libraryView() {
    var bySort = function (a, b) { return (Number(a.sort) || 0) - (Number(b.sort) || 0); };
    return {
      ok: true, kinds: Content.KINDS, categories: Content.CATEGORIES,
      starters: { scripts: !lib.ScriptLibrary.length, resources: !lib.Resources.length },
      scripts: libRows('ScriptLibrary').map(function (r) {
        return { id: r.id, kind: Content.kindOf(r.kind), title: r.title, subject: r.subject || '', html: r.html, version: r.version || '1', sort: r.sort, active: Boolean(Content.isActive(r)) };
      }).sort(bySort),
      resources: libRows('Resources').map(function (r) {
        return { id: r.id, title: r.title, url: r.url, category: r.category, audience: r.audience, sort: r.sort, active: Boolean(Content.isActive(r)) };
      }).sort(bySort)
    };
  }
  function mayAct(token, actorId) {
    return token === TOKEN && signedInAs && signedInAs.some(function (p) { return p.id === actorId; });
  }
  function hubFor(actorId) {
    var mine = invites.filter(function (r) { return r.credited_to_id === actorId; });
    var actor = signedInAs.filter(function (p) { return p.id === actorId; })[0];
    var goals = { totalJudges: 173, judgesPerStudent: 5, asksPerStudent: 7 };
    // A parent recruiting as "Me" (or an admin seeing the app as a parent) also gets each family student's counts.
    var parentRow = actor && actor.role === 'parent' ? rosterRows.filter(function (r) { return r.id === actorId; })[0] : null;
    var fam = parentRow
      ? rosterRows.filter(function (r) { return r.active === 'TRUE' && r.is_student === 'TRUE' && r.role === 'student' && r.family_id === parentRow.family_id; }).map(function (st) {
        var c = Invites.hub(invites.filter(function (r) { return r.credited_to_id === st.id; }), [], LOOKUPS.statuses, goals, TODAY, LOOKUPS.judgeTypes).counts;
        var got = Judges.creditFor(judgeRows, judgeMatches, st.id);
        return { id: st.id, first_name: st.first_name, last_initial: st.last_initial, last_name: st.last_name || '', asks: c.asks, said_yes: c.said_yes, judges: got.judges, slots: got.slots, no_slots: got.no_slots };
      }) : undefined;
    // ...and every ask credited to those students, for the Me view's lists (src/server/invites.js familyAsks).
    var notes = Judges.creditNotes(mine, judgeRows, judgeMatches, rosterRows, actorId, LOOKUPS.statuses);
    var slotCounts = Judges.slotCounts(mine, judgeRows, LOOKUPS.statuses, judgeMatches);
    var famAsks = parentRow
      ? rosterRows.filter(function (r) { return r.active === 'TRUE' && r.is_student === 'TRUE' && r.role === 'student' && r.family_id === parentRow.family_id; }).map(function (st) {
        var theirs = invites.filter(function (r) { return r.credited_to_id === st.id; });
        var h = Invites.hub(theirs, contacts, LOOKUPS.statuses, goals, TODAY, LOOKUPS.judgeTypes);
        Object.assign(notes, Judges.creditNotes(theirs, judgeRows, judgeMatches, rosterRows, st.id, LOOKUPS.statuses));
        Object.assign(slotCounts, Judges.slotCounts(theirs, judgeRows, LOOKUPS.statuses, judgeMatches));
        return { actor: { id: st.id, first_name: st.first_name, last_initial: st.last_initial, last_name: st.last_name || '', role: 'student' }, hub: { people: h.people, counts: h.counts } };
      }) : undefined;
    return {
      family: fam,
      family_asks: famAsks,
      credit_choices: signedInAs[0].role === 'admin' ? Judges.referrers(rosterRows).map(function (p) {
        var f = rosterFamilies.filter(function (x) { return x.id === p.family_id; })[0];
        return { id: p.id, name: p.name, role: p.role, family: f ? f.name : '' };
      }) : undefined,
      ok: true, actor: actor, today: TODAY, recruiting_start: CONFIG.recruiting_start,
      can_confirm: signedInAs[0].role === 'admin',
      lookups: { judgeTypes: slim(LOOKUPS.judgeTypes), relationships: slim(LOOKUPS.relationships), methods: slim(LOOKUPS.methods), statuses: slim(LOOKUPS.statuses) },
      retired_labels: Settings.retiredLabels([LOOKUPS.judgeTypes, LOOKUPS.relationships, LOOKUPS.methods, LOOKUPS.statuses]),
      hub: Invites.hub(mine, contacts, LOOKUPS.statuses, goals, TODAY, LOOKUPS.judgeTypes),
      credit: Judges.creditFor(judgeRows, judgeMatches, actorId),
      credit_notes: notes,
      slot_counts: slotCounts,
      club: { slots: stats().slots, need: 356, target: 380, slot_goal: 380, asks: invites.length + 6, ask_goal: 7 * 9, judges: stats().judges }
    };
  }

  function stats() {
    // The chart grows by each judge's date registered (issue 66); ?empty shows the page before any count.
    var s = Stats.build({ config: CONFIG, milestones: MILESTONES, snapshots: snaps, judges: /[?&]empty/.test(location.search) ? [] : judgeRows, today: TODAY });
    s.ok = true;
    return JSON.parse(JSON.stringify(s));
  }
  var handlers = {
    helpPage: function () { return ${HELP}; },
    requestCode: function () { return { ok: true, message: 'If that email is on the club roster, a sign-in code is on its way.' }; },
    verifyCode: function (email, code) {
      if (code !== '123456') return { ok: false, message: 'That code is wrong or has expired. Check your newest email, or ask for a new code.' };
      signedInAs = /^student@/i.test(email) ? solo : /^admin@/i.test(email) ? adminPeople : family;
      var out = { ok: true, token: TOKEN, me: signedInAs[0], actors: signedInAs };
      // Like the server: someone who recruits only as themselves gets their hub with the sign-in.
      if (signedInAs.length === 1 && signedInAs[0].role !== 'admin') out.hub = handlers.hubData(TOKEN, signedInAs[0].id);
      return out;
    },
    whoAmI: function (token, hubActorId, viewingAs) {
      if (token !== TOKEN || window.previewEndSession) return { ok: false, signedIn: false };
      signedInAs = signedInAs || family; // a reload keeps the preview's sign-in usable
      var people = signedInAs;
      var out = { ok: true, me: people[0], actors: people };
      // Like the server: the hub for the person this device recruits as (an admin only while seeing the app as them).
      if (typeof hubActorId === 'string' && hubActorId && (people[0].role !== 'admin' || viewingAs === true) && mayAct(token, hubActorId)) {
        out.hub = handlers.hubData(token, hubActorId);
      }
      return out;
    },
    // After sign-in: the Guide, organizations, and Club progress in one call, like the server.
    memberWarmup: function (token) {
      if (token !== TOKEN || !signedInAs) return { ok: false, signedIn: false };
      return { ok: true, content: handlers.memberContent(), orgs: handlers.orgData(), board: handlers.clubBoard() };
    },
    signOut: function () { signedInAs = null; return { ok: true }; },
    // Club progress: the real rules from src/shared/board.js on made-up invites plus any logged in this preview.
    clubBoard: function () {
      if (!signedInAs) return { ok: false, signedIn: false };
      var seed = [['s1', 'st-asked', '2026-11-03'], ['s1', 'st-said-yes', '2026-11-10'], ['s9', 'st-asked', '2026-11-11'],
        ['s9', 'st-registered', '2026-11-18'], ['s9', 'st-asked', '2026-11-19'], ['s2', 'st-declined', '2026-11-24'],
        ['p1', 'st-asked', '2026-11-20']].map(function (x, i) {
        return { id: 'b' + i, credited_to_id: x[0], status_id: x[1], created_at: x[2], judge_type_id: '' };
      });
      // Recent made-up activity for the admins' "Activity by person" chart: asks, follow-ups (contacts after the first
      // on an ask), and organization contacts, dated from today so Today, Last 7 days, and Last 30 days all have rows.
      // Only with ?activity in the address (or window.previewActivity from ui-check), so other checks keep their counts.
      var withActivity = window.previewActivity || ACTIVITY_IN_URL;
      var ago = function (n) { var d = new Date(TODAY + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
      (withActivity ? [['s9', 0], ['s9', 0], ['p1', 0], ['s1', 3], ['s1', 3], ['s9', 5], ['s2', 20]] : []).forEach(function (x, i) {
        seed.push({ id: 'act' + i, credited_to_id: x[0], status_id: 'st-asked', created_at: ago(x[1]), judge_type_id: '' });
      });
      var actContacts = (withActivity ? [['act0', 0], ['act0', 0], ['act3', 3], ['act3', 1], ['act2', 2], ['act2', 0], ['act6', 20], ['act6', 12]] : [])
        .map(function (x) { return { invite_id: x[0], created_at: ago(x[1]) }; });
      var actOrgContacts = (withActivity ? [{ entered_by_id: 'p7', created_at: ago(0) }, { entered_by_id: 's9', created_at: ago(4) }] : [])
        .concat(orgContacts);
      // ui-check sets window.previewBigClub to add 12 made-up rival families (one student, 5 asks each), so the viewer's
      // own places fall below the big screen's top 10 students and top 5 families.
      var roster = rosterRows, fams = rosterFamilies;
      if (window.previewBigClub) {
        roster = roster.slice(); fams = fams.slice();
        for (var k = 0; k < 12; k++) {
          roster.push({ id: 'rv' + k, first_name: 'Rival' + String.fromCharCode(65 + k), last_initial: 'R', role: 'student', family_id: 'fam-rv' + k, is_student: 'TRUE', active: 'TRUE' });
          fams.push({ id: 'fam-rv' + k, name: 'Rival' + String.fromCharCode(65 + k), active: 'TRUE' });
          for (var n = 0; n < 5; n++) seed.push({ id: 'rv' + k + '-' + n, credited_to_id: 'rv' + k, status_id: 'st-asked', created_at: '2026-11-12', judge_type_id: '' });
        }
      }
      // ui-check sets window.previewNoImport to see the big screen before any NCFCA sign-up import (no slots yet).
      var registered = window.previewNoImport ? [] : judgeRows;
      var matches = judgeMatches;
      var board = Board.build({ invites: invites.concat(seed), statuses: LOOKUPS.statuses, judgeTypes: LOOKUPS.judgeTypes, roster: roster,
        families: fams, registered: registered, matches: matches, contacts: actContacts, orgContacts: actOrgContacts, recruitingStart: CONFIG.recruiting_start, today: TODAY, timeZone: 'America/Chicago' });
      var me = signedInAs[0];
      var mine = me.role === 'admin' ? [] : signedInAs.map(function (p) { return p.id; });
      var fam = (rosterRows.filter(function (r) { return r.id === me.id; })[0] || {}).family_id || '';
      var out = Board.forViewer(board, mine, fam, me.role === 'admin');
      out.ask_goal = 7 * 9; // as on the preview hub's Club goals tile
      out.ok = true;
      return out;
    },
    // ui-check sets window.previewEndSession to see how a background refresh handles a sign-in that has ended.
    orgData: function () { return signedInAs && !window.previewEndSession ? orgView() : { ok: false, signedIn: false }; },
    orgSave: function (token, actorId, c, requestId) {
      if (!signedInAs) return { ok: false, signedIn: false };
      var me = orgMe();
      c = c || {};
      // ui-check sets window.previewOrgFail to an action name to see how the page handles one failed change.
      if (window.previewOrgFail && c.action === window.previewOrgFail) { window.previewOrgFail = ''; return { ok: false, message: 'Simulated failure.' }; }
      var claims = c.action === 'add' || c.action === 'claim';
      if (claims && !Orgs.canClaimFor(me, rosterRows, actorId)) return { ok: false, message: 'Organizations are claimed for a student.' };
      if (c.action === 'add') {
        var v = Orgs.validateNew(c.org, orgCats);
        if (!v.ok) return v;
        var dup = Orgs.findDuplicate(v.value.name, orgRows);
        var open = Boolean(dup) && !dup.claimed_by_id && Orgs.statusOf(dup) === 'open';
        if (dup) return { ok: false, duplicate: { id: dup.id, name: dup.name, claimed: !open }, message: open ? 'That organization is already on the list. You can claim it.' : 'That organization is already on the list and isn\u2019t open to claim.' };
        var nid = 'org-' + (orgRows.length + 1);
        orgRows.push({ id: nid, name: v.value.name, category_id: v.value.category_id, public_contact: v.value.public_contact, claimed_by_id: actorId, status_id: 'claimed', notes: v.value.notes });
        var o1 = orgView(); o1.saved = nid; return o1;
      }
      var org = orgRows.filter(function (o) { return o.id === c.org_id; })[0];
      if (!org) return { ok: false, message: 'That organization wasn\u2019t found. Please reload.' };
      if (c.action === 'claim') {
        if (org.claimed_by_id || Orgs.statusOf(org) !== 'open') return { ok: false, message: 'Someone already claimed that organization.' };
        org.claimed_by_id = actorId; org.status_id = 'claimed';
      } else if (c.action === 'reassign') {
        if (me.role !== 'admin') return { ok: false, message: 'Only an admin can reassign an organization.' };
        if (!Orgs.isStudentRow(Orgs.rowById(rosterRows, c.to_id))) return { ok: false, message: 'Pick a student to reassign it to.' };
        if (!Orgs.sameFamily(Orgs.rowById(rosterRows, c.to_id), Orgs.rowById(rosterRows, org.claimed_by_id))) org.notes = '';
        org.claimed_by_id = c.to_id;
        if (Orgs.statusOf(org) === 'open') org.status_id = 'claimed';
      } else {
        if (!org.claimed_by_id) return { ok: false, message: 'Claim it first.' };
        if (!Orgs.canEdit(me, rosterRows, org)) return { ok: false, message: 'Only the family it\u2019s claimed for, or an admin, can change that.' };
        if (c.action === 'status') { var st = Orgs.validateStatus(c.status_id); if (!st.ok) return st; org.status_id = st.value; }
        else if (c.action === 'notes') { var n = Orgs.validateNotes(c.notes); if (!n.ok) return n; org.notes = n.value; }
        else if (c.action === 'contact') {
          var f = Invites.validateFollowUp(c.contact, LOOKUPS.methods, TODAY, CONFIG.recruiting_start);
          if (!f.ok) return f;
          orgContacts.push({ org_id: org.id, method_id: f.value.method_id, contact_date: f.value.contact_date, outcome: f.value.outcome, entered_by_id: me.id, created_at: new Date().toISOString() });
          if (org.status_id === 'claimed') org.status_id = 'contacted';
        } else if (c.action === 'release') { org.claimed_by_id = ''; org.status_id = 'open'; org.notes = ''; }
        else if (c.action === 'update') { // contact, status, and notes together: all or none, as on the server
          if (requestId && doneRequests[requestId]) { var again = orgView(); again.saved = org.id; return again; } // a repeat
          var uf = null, us = null, un = null;
          if (c.contact) { uf = Invites.validateFollowUp(c.contact, LOOKUPS.methods, TODAY, CONFIG.recruiting_start); if (!uf.ok) return uf; }
          if (c.status_id !== undefined) { us = Orgs.validateStatus(c.status_id); if (!us.ok) return us; }
          if (c.notes !== undefined) { un = Orgs.validateNotes(c.notes); if (!un.ok) return un; }
          if (!uf && !us && !un) return { ok: false, message: 'Nothing to save.' };
          if (uf) orgContacts.push({ org_id: org.id, method_id: uf.value.method_id, contact_date: uf.value.contact_date, outcome: uf.value.outcome, entered_by_id: me.id, created_at: new Date().toISOString() });
          if (us) org.status_id = us.value; else if (uf && org.status_id === 'claimed') org.status_id = 'contacted';
          if (un) org.notes = un.value;
          if (requestId) doneRequests[requestId] = true;
        } else return { ok: false, message: 'Nothing to save.' };
      }
      var o2 = orgView(); o2.saved = org.id; return o2;
    },
    // Roster admin: the real rules from src/shared/roster.js on made-up people (admin@example.com is the admin).
    settingsData: function () {
      if (!signedInAs) return { ok: false, signedIn: false };
      if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can change settings.' };
      return settingsView();
    },
    settingsSave: function (token, change) {
      if (!signedInAs) return { ok: false, signedIn: false };
      if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can change settings.' };
      // ui-check sets window.previewSettingsFail to see how the page handles one failed save.
      if (window.previewSettingsFail) { window.previewSettingsFail = false; return { ok: false, message: 'Simulated failure.' }; }
      var r = settingsApply(change || {});
      if (!r.ok) return r;
      var out = settingsView();
      out.saved = r.id;
      return out;
    },
    rosterData: function () {
      if (!signedInAs) return { ok: false, signedIn: false };
      if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can manage the roster.' };
      return rosterView();
    },
    rosterSave: function (token, person) {
      if (!signedInAs) return { ok: false, signedIn: false };
      if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can manage the roster.' };
      var c = Roster.validatePerson(person, rosterRows, rosterFamilies, signedInAs[0].id);
      if (!c.ok) return c;
      if (c.newFamily) {
        c.value.family_id = 'fam-' + (rosterFamilies.length + 1);
        rosterFamilies.push({ id: c.value.family_id, name: c.newFamily, active: 'TRUE' });
      }
      var id = person.id;
      if (id) {
        var row = rosterRows.filter(function (r) { return r.id === id; })[0];
        if (!Roster.changedFields(row, c.value).length) return { ok: false, message: 'Nothing to save.' };
        Object.keys(c.value).forEach(function (k) { row[k] = c.value[k]; });
      } else {
        id = 'r' + (rosterRows.length + 1);
        c.value.id = id;
        rosterRows.push(c.value);
      }
      syncAdminPeople();
      var out = rosterView();
      out.saved = id;
      return out;
    },
    // Roster import: the real rules from src/shared/roster-import.js on a made-up sheet. Any Google Sheets link reads it,
    // except one whose id has "missing" in it (as if not shared with the hub). The template is a stand-in link.
    rosterImportCheck: function (token, link) { return previewImport(link, null); },
    rosterImportAdd: function (token, link, expected) { return previewImport(link, expected); },
    rosterTemplate: function () {
      if (!signedInAs) return { ok: false, signedIn: false };
      if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can manage the roster.' };
      return { ok: true, url: PREVIEW_TEMPLATE, sharedWith: 'admin@example.com' };
    },
    // The Guide: the club's real rows from src/shared/guide-library.js, plus one email to show the subject and Copy buttons.
    // Template library: the real rules from src/shared/library.js. Until a tab has rows the starters show, and the
    // first save copies them in, as on the server (src/server/admin-library.js).
    libraryData: function () {
      if (!signedInAs) return { ok: false, signedIn: false };
      if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can change the library.' };
      return libraryView();
    },
    librarySave: function (token, change) {
      if (!signedInAs) return { ok: false, signedIn: false };
      if (signedInAs[0].role !== 'admin') return { ok: false, message: 'Only an admin can change the library.' };
      var c = change || {};
      if (['script', 'resource', 'move'].indexOf(c.kind) < 0) return { ok: false, message: 'Something went wrong. Please try again.' };
      var table = c.kind === 'script' ? 'ScriptLibrary' : c.kind === 'resource' ? 'Resources' : c.table;
      if (!lib[table]) return { ok: false, message: 'Something went wrong. Please try again.' };
      var rows = libRows(table), saved = c.id;
      if (c.kind === 'move') {
        var order = Library.moveRow(rows, c.id, c.dir);
        if (!order.length) return { ok: false, message: 'That can\u2019t move that way.' };
        libSeed(table);
        order.forEach(function (o) { lib[table].filter(function (r) { return r.id === o.id; })[0].sort = o.sort; });
      } else {
        var item = Object.assign({}, c);
        if (c.kind === 'script') item.kind = c.kind_of;
        var v = c.kind === 'script' ? Library.checkScript(item, rows) : Library.checkResource(item, rows);
        if (!v.ok) return v;
        libSeed(table);
        if (v.isNew) { saved = (c.kind === 'script' ? 'sl-new-' : 'res-new-') + (lib[table].length + 1); v.value.id = saved; lib[table].push(v.value); }
        else Object.assign(lib[table].filter(function (r) { return r.id === c.id; })[0], v.value);
      }
      var out = libraryView();
      out.saved = saved;
      return out;
    },
    // Your own versions of scripts (src/server/content.js): kept per signed-in person, flagged when the club's changes.
    myScriptSave: function (token, scriptId, html) {
      if (!signedInAs) return { ok: false, signedIn: false };
      var script = guideNow().scripts.filter(function (x) { return x.id === scriptId; })[0];
      if (!script) return { ok: false, message: 'That script isn\u2019t in the Guide any more. Please reload.' };
      var who = signedInAs[0].id;
      myCopies[who] = myCopies[who] || {};
      if (html === null) { delete myCopies[who][scriptId]; return handlers.memberContent(); }
      var c = Library.checkCopy(html);
      if (!c.ok) return c;
      myCopies[who][scriptId] = { html: c.value, based_on_version: script.version };
      return handlers.memberContent();
    },
    memberContent: function () {
      if (!signedInAs) return { ok: false, signedIn: false };
      var g = guideNow(), mine = {}, saved = myCopies[signedInAs[0].id] || {};
      g.scripts.forEach(function (x) {
        if (saved[x.id]) mine[x.id] = { html: Content.fill(saved[x.id].html, Content.placeholders(CONFIG), true), outdated: Number(saved[x.id].based_on_version) < Number(x.version) };
      });
      return { ok: true, guide: g, mine: mine };
    },
    sampleGuide: function () {
      return { ok: true, guide: Content.guide(GuideLibrary.scripts.concat([{ id: 'sl-email', kind: 'email', title: 'Sample email', subject: 'Will you judge?', html: '<p>Hello <b>friend</b>,</p><ul><li>One round</li><li>About 3 hours</li></ul><p>Thanks!</p>' +
        // Unsafe markup a sheet cell could hold: the Guide must drop it (checked by scripts/ui-check.mjs).
        '<img src=x onerror="window.__guideXss=1"><script>window.__guideXss=2<\\/script><a href="javascript:window.__guideXss=3">unsafe link</a><svg><style>SVG-STYLE-TEXT</style></svg>' +
        // Cases where pattern matching and the browser disagree (PR #14 follow-up); Copy must match the screen.
        '<p><a data-href="https://youtu.be/WRONG" href=" https://ncfca.org/judge ">Sign up</a> &amp;#39;</p>' +
        '<svg><svg>x</svg>HIDDEN-SVG-TEXT</svg><p>Part 1</p><svg/><p>Part 2</p>' +
        // A <form> whose inputs override its properties (must not freeze the page) and indented, multi-line HTML.
        '<input name="nextSibling" form="f"><form id="f"><p>FORM-TEXT</p></form>' +
        '<ul>\\n  <li>Alpha</li>\\n  <li>Beta</li>\\n</ul><b>Note:</b><p>Call\\n    them.</p>' +
        '<ul><li><p>Loose one</p></li><li><p>Loose two</p></li></ul><ul><li></li><li>After empty</li></ul><ul><li></li></ul><p>Then text</p><ul><li>Note \u2022 <p>Own line</p></li></ul>', sort: '3', active: 'TRUE' }]), [], CONFIG) };
    },
    // ui-check sets window.previewStatsFail to see how the big screen handles progress numbers that don't load.
    publicStats: function () { return window.previewStatsFail ? { ok: false } : stats(); },
    hubData: function (token, actorId) {
      if (token !== TOKEN) return { ok: false, signedIn: false };
      return mayAct(token, actorId) ? JSON.parse(JSON.stringify(hubFor(actorId))) : { ok: false, message: 'You can’t log invites for that person.' };
    },
    logInvite: function (token, actorId, entry, confirmDuplicate, requestId) {
      if (token !== TOKEN) return { ok: false, signedIn: false };
      if (!mayAct(token, actorId)) return { ok: false, message: 'You can’t log invites for that person.' };
      // A repeated request id answers as the first save did, without saving again (src/server/invites.js).
      if (requestId && doneRequests[requestId]) { var again = JSON.parse(JSON.stringify(hubFor(actorId))); again.saved = doneRequests[requestId]; again.already_registered = false; return again; }
      var v = Invites.validateNew(entry, LOOKUPS, TODAY, CONFIG.recruiting_start);
      if (!v.ok) return v;
      var dup = Invites.findDuplicate(v.value, invites);
      if (dup && confirmDuplicate !== true) return { ok: false, duplicate: { date: dup.date } };
      var id = 'inv-' + (invites.length + 1);
      var row = JSON.parse(JSON.stringify(v.value));
      row.id = id; row.credited_to_id = actorId; row.created_at = TODAY + 'T12:00:00Z';
      invites.push(row);
      contacts.push({ invite_id: id, contact_date: v.value.contact_date, method_id: v.value.method_id, outcome: '' });
      var only = {};
      Judges.judgesFor(v.value, judgeRows).forEach(function (h) { only[h] = true; });
      var reg = Object.keys(only).length ? applyRefresh(only).marked.indexOf(id) >= 0 : false;
      if (requestId) doneRequests[requestId] = id;
      var out = JSON.parse(JSON.stringify(hubFor(actorId)));
      out.saved = id;
      out.already_registered = reg;
      return out;
    },
    updateInvite: function (token, actorId, inviteId, change, requestId) {
      if (token !== TOKEN) return { ok: false, signedIn: false };
      if (!mayAct(token, actorId)) return { ok: false, message: 'You can’t log invites for that person.' };
      if (requestId && doneRequests[requestId]) return JSON.parse(JSON.stringify(hubFor(actorId))); // a repeat: saved already
      var row = invites.filter(function (r) { return r.id === inviteId && r.credited_to_id === actorId; })[0];
      if (!row) return { ok: false, message: 'That invite wasn’t found.' };
      // Registered is the club's to set (same rule as src/server/invites.js).
      var club = signedInAs[0].role === 'admin';
      var isReg = function (id) { return LOOKUPS.statuses.some(function (st) { return st.id === id && st.stage === 'registered'; }); };
      if (isReg(change.status_id) && !club) return { ok: false, message: 'Only the club can mark someone Registered, once they\u2019ve signed up.' };
      if (change.status_id && isReg(row.status_id) && !club) return { ok: false, message: 'The club confirmed this person registered, so only the club can change where things stand.' };
      // Everything is checked before anything changes, as on the server, so a refused save writes nothing.
      var n = change.notes !== undefined ? Invites.validateNotes(change.notes) : null;
      if (n && !n.ok) return n;
      var f = change.follow_up ? Invites.validateFollowUp(change.follow_up, LOOKUPS.methods, TODAY, CONFIG.recruiting_start) : null;
      if (f && !f.ok) return f;
      // Moving the ask (src/server/invites.js): to an active student or parent this person may act for; a Registered ask
      // only by an admin, and its judge's credit moves with it.
      var credit = null;
      if (change.credit_to !== undefined) {
        credit = Judges.referrers(rosterRows).filter(function (p) { return p.id === change.credit_to; })[0] || null;
        if (!credit || !mayAct(token, credit.id)) return { ok: false, message: 'Pick someone from the list to move this ask to.' };
        if (credit.id !== actorId && isReg(row.status_id) && !club) return { ok: false, message: 'The club linked this person to a registered judge, so only the club can change who gets credit.' };
      }
      if (n) row.notes = n.value;
      if (change.status_id) row.status_id = change.status_id;
      if (credit && credit.id !== actorId) {
        judgeMatches.forEach(function (m) { if (m.invite_id === row.id && m.credited_to_id === actorId) m.credited_to_id = credit.id; });
        row.credited_to_id = credit.id;
      }
      if (f) contacts.push({ invite_id: inviteId, contact_date: f.value.contact_date, method_id: f.value.method_id, outcome: f.value.outcome });
      if (requestId) doneRequests[requestId] = true;
      return JSON.parse(JSON.stringify(hubFor(actorId)));
    },
    judgesData: function (token) {
      if (!isAdminNow(token)) return { ok: false, message: 'Only an admin can manage registered judges.' };
      return JSON.parse(JSON.stringify(judgesView()));
    },
    judgeSave: function (token, j) {
      if (!isAdminNow(token)) return { ok: false, message: 'Only an admin can manage registered judges.' };
      var c = Judges.validate(j, { rows: judgeRows, judgeTypes: LOOKUPS.judgeTypes, roster: rosterRows, matches: judgeMatches, today: TODAY, recruitingStart: CONFIG.recruiting_start });
      if (!c.ok) return c;
      var id = j.id;
      if (id) { var row = judgeRows.filter(function (r) { return r.id === id; })[0]; Object.keys(c.value).forEach(function (k) { row[k] = c.value[k]; }); }
      else { id = 'pj' + (judgeRows.length + 1); c.value.id = id; c.value.active = 'TRUE'; judgeRows.push(c.value); }
      setJudgeRef(id, c.referred_by_id);
      var out = judgesChanged();
      out.saved = id;
      return out;
    },
    judgeRemove: function (token, id) {
      if (!isAdminNow(token)) return { ok: false, message: 'Only an admin can manage registered judges.' };
      var row = Judges.activeRows(judgeRows).filter(function (r) { return r.id === id; })[0];
      if (!row) return { ok: false, message: 'That judge wasn’t found. Please reload the list.' };
      row.active = 'FALSE';
      return judgesChanged();
    },
    judgeReview: function (token, c) {
      if (!isAdminNow(token)) return { ok: false, message: 'Only an admin can manage registered judges.' };
      var it = Judges.reviewItems(judgeRows, judgeMatches, invites, rosterRows, kept).filter(function (x) { return x.judge_id === c.judge_id && x.key === c.key; })[0];
      if (!it) return { ok: false, message: 'This changed since the list loaded. Please reload.' };
      if (c.action === 'keep') { kept[c.judge_id] = c.key; return judgesChanged(); }
      if (it.invite_ids.indexOf(c.invite_id) < 0) return { ok: false, message: 'Pick one of the asks shown.' };
      var inv = invites.filter(function (x) { return x.id === c.invite_id; })[0];
      setJudgeRef(c.judge_id, inv.credited_to_id);
      judgeMatches.filter(function (m) { return m.registered_judge_id === c.judge_id; })[0].invite_id = inv.id;
      inv.status_id = 'st-registered';
      delete kept[c.judge_id];
      return judgesChanged();
    },
    judgesRefresh: function (token) {
      if (!isAdminNow(token)) return { ok: false, message: 'Only an admin can manage registered judges.' };
      var r = applyRefresh(null);
      refreshedAt = new Date().toISOString();
      var out = judgesChanged();
      out.refresh = { marked: r.marked.length, linked: r.linked, credited: r.credited };
      return out;
    },
    judgesAssign: function (token, list) {
      if (!isAdminNow(token)) return { ok: false, message: 'Only an admin can manage registered judges.' };
      for (var i = 0; i < list.length; i++) { var c = Judges.checkReferrer(list[i].referred_by_id, rosterRows); if (!c.ok) return c; }
      list.forEach(function (x) { setJudgeRef(x.id, x.referred_by_id); });
      return judgesChanged();
    }
  };
  // Instant saves: ?slow makes the saves (and org saves) take 3 seconds and ?fail makes them fail to reach the server, so the
  // "Saving…" and "didn't save" states can be seen. ui-check sets window.previewFail (no answer, nothing saved) or
  // window.previewLost (saved, but the answer is lost) to a list of function names.
  var SAVES = ['logInvite', 'updateInvite', 'orgSave'];
  var doneRequests = {};
  if (/[?&]slow(?:[=&]|$)/.test(location.search)) window.previewSlow = SAVES;
  if (/[?&]fail(?:[=&]|$)/.test(location.search)) window.previewFail = SAVES;
  function listed(list, name) { return !!list && list.indexOf(name) >= 0; }
  function runner(success, failure) {
    var r = {
      withSuccessHandler: function (f) { return runner(f, failure); },
      withFailureHandler: function (f) { return runner(success, f); }
    };
    Object.keys(handlers).forEach(function (name) {
      r[name] = function () {
        var args = arguments;
        // ui-check can set window.previewDelay to make the next calls slow and test overlapping requests, and
        // window.previewAnswerEarly to have a slow call answer with the data as it was when asked (as a server does).
        var early = window.previewAnswerEarly, answer = early ? JSON.parse(JSON.stringify(handlers[name].apply(null, args))) : null;
        var wait = listed(window.previewSlow, name) ? 3000 : window.previewDelay || 250;
        if (listed(window.previewFail, name) || listed(window.previewLost, name)) {
          var lost = listed(window.previewLost, name);
          setTimeout(function () { if (lost) handlers[name].apply(null, args); if (failure) failure(new Error('offline')); }, wait);
          return;
        }
        setTimeout(function () { if (success) success(early ? answer : handlers[name].apply(null, args)); }, wait);
      };
    });
    // Faster open: ?slowopen makes the sign-in check on opening take 3 seconds, and ?offline (or window.previewOffline,
    // set by ui-check) makes it fail to reach the server, so the opening frame and its Try again can be seen.
    var plainWho = r.whoAmI;
    r.whoAmI = function () {
      var args = arguments;
      if (window.previewOffline || /[?&]offline(?:[=&]|$)/.test(location.search)) {
        setTimeout(function () { if (failure) failure(new Error('offline')); }, 400);
        return;
      }
      if (/[?&]slowopen(?:[=&]|$)/.test(location.search)) {
        setTimeout(function () { if (success) success(handlers.whoAmI.apply(null, args)); }, 3000);
        return;
      }
      plainWho.apply(null, args);
    };
    return r;
  }
  window.google = { script: { run: runner(null, null) } };
  document.addEventListener('DOMContentLoaded', function () {
    var b = document.createElement('div');
    b.textContent = 'Preview only: any email works; the code is 123456.';
    b.setAttribute('style', 'background:#222;color:#fff;font:600 13px system-ui;padding:6px 12px;text-align:center');
    document.body.insertBefore(b, document.body.firstChild);
  });
})();
</script>`;

createServer((req, res) => {
  const url = req.url.split(/[?#]/)[0];
  if (url !== '/' && url !== '/index.html') {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  // Mimic Apps Script: escaped <?= name ?> scriptlets, and the viewport tag main.js adds with addMetaTag.
  const html = readFileSync('src/client/index.html', 'utf8')
    .replace(/<\?=\s*(\w+)\s*\?>/g, (_, name) => escape(vars[name] ?? ''))
    .replace('<head>', '<head>\n  <meta name="viewport" content="width=device-width, initial-scale=1">')
    .replace('</head>', () => `<script>\n${SHARED}\n</script>` + FAKE_SERVER + '\n</head>');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}).listen(port, '127.0.0.1', () => {
  process.stdout.write(`Preview running at http://localhost:${port}\n`);
});
