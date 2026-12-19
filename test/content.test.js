'use strict';
// Tests for the members' Guide (src/shared/content.js, src/server/content.js). Every person and address is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Content = require('../src/shared/content.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));

test('Content.guide: empty tabs fall back to the starter rows', () => {
  const g = Content.guide([], []);
  assert.equal(g.scripts.length, 15);
  assert.equal(g.scripts[0].id, 'sl-text-invite');
  assert.ok(g.resources.length >= 8);
  assert.ok(g.resources.every((r) => /^https:\/\//.test(r.url)));
});

test('Content.guide: sheet rows replace the starter rows, sorted, and only usable rows are kept', () => {
  const rows = [
    { id: 's2', kind: 'email', title: 'Church email', subject: 'Judges needed', html: '<p>Hi</p>', sort: '2', active: 'TRUE' },
    { id: 's1', kind: 'TEXT', title: 'Text', subject: '', html: 'Plain text', sort: '1', active: '' },
    { id: 's3', kind: 'template', title: 'Older name', subject: 'S', html: '<p>x</p>', sort: '3', active: 'TRUE' },
    { id: 'off', kind: 'text', title: 'Retired', html: '<p>x</p>', sort: '0', active: 'FALSE' },
    { id: 'bad-kind', kind: 'secret', title: 'X', html: '<p>x</p>', sort: '0', active: 'TRUE' },
    { id: 'no-title', kind: 'text', title: ' ', html: '<p>x</p>', sort: '0', active: 'TRUE' },
    { id: 'empty', kind: 'text', title: 'Empty', html: '  ', sort: '0', active: 'TRUE' },
    { id: 'huge', kind: 'text', title: 'Huge', html: 'x'.repeat(20001), sort: '0', active: 'TRUE' },
    { id: '', kind: 'text', title: 'No id', html: '<p>x</p>', sort: '0', active: 'TRUE' },
  ];
  const g = Content.guide(rows, []);
  assert.deepEqual(g.scripts.map((s) => [s.id, s.kind]), [['s1', 'text'], ['s2', 'email'], ['s3', 'email']]);
  assert.equal(g.scripts[1].subject, 'Judges needed');
});

test('Content.guide: resources need an https link, a known category, and default to the public audience', () => {
  const rows = [
    { id: 'r1', title: 'Flyer', url: 'https://docs.google.com/presentation/d/x/edit', category: 'Printable', audience: 'members', sort: '1', active: 'TRUE' },
    { id: 'r2', title: 'Video', url: ' https://youtu.be/x ', category: 'video', audience: '', sort: '2', active: 'TRUE' },
    { id: 'r3', title: 'Plain http', url: 'http://ncfca.org/judge', category: 'ncfca', sort: '3', active: 'TRUE' },
    { id: 'r4', title: 'Script link', url: 'javascript:alert(1)', category: 'link', sort: '4', active: 'TRUE' },
    { id: 'r5', title: 'Odd category', url: 'https://ncfca.org', category: 'other', sort: '5', active: 'TRUE' },
    { id: 'r6', title: 'Quote in link', url: 'https://ncfca.org/"onmouseover', category: 'link', sort: '6', active: 'TRUE' },
  ];
  const g = Content.guide([], rows);
  assert.deepEqual(plain(g.resources).map((r) => [r.id, r.category, r.audience, r.url]), [
    ['r1', 'printable', 'members', 'https://docs.google.com/presentation/d/x/edit'],
    ['r2', 'video', 'public', 'https://youtu.be/x'],
  ]);
});

const ROSTER = [
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
];

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}

test('memberContent: signed-in members get the Guide; everyone else is asked to sign in', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.memberContent('not-a-token')), { ok: false, signedIn: false });
  assert.deepEqual(plain(env.context.memberContent()), { ok: false, signedIn: false });
  const r = plain(env.context.memberContent(env.signIn('parent@example.com')));
  assert.equal(r.ok, true);
  assert.equal(r.guide.scripts[0].id, 'sl-text-invite');
});

test('memberContent: rows an admin adds to the sheet are served, and only the Guide tabs are read', () => {
  const env = setupEnv();
  const token = env.signIn('parent@example.com');
  env.context.Db.append('ScriptLibrary', { id: 'sl-1', kind: 'prayer', title: 'Pray', subject: '', html: '<p>Pray</p>', sort: '1', version: '1', active: 'TRUE' });
  const read = [];
  const original = env.context.Db.readTable;
  env.context.Db.readTable = (name) => { read.push(name); return original(name); };
  const r = plain(env.context.memberContent(token));
  assert.deepEqual(r.guide.scripts.map((s) => s.id), ['sl-1']);
  assert.ok(!read.includes('Invites') && !read.includes('Contacts'), `read ${read.join(', ')}`);
});

// Phase 1e-2: the club's library (src/shared/guide-library.js), first copied from one club's 2027 docs.
const GuideLibrary = require('../src/shared/guide-library.js');
const Schema = require('../src/shared/schema.js');
// A made-up club, as in the preview (scripts/dev.mjs).
const SAMPLE = Schema.parseConfig([
  { key: 'club_short_name', value: 'Lakeside' }, { key: 'lead_name', value: 'Jordan Avery' },
  { key: 'contact_email', value: 'judges@lakeside.example.org' }, { key: 'tournament_name', value: 'Lakeside Qualifier' },
  { key: 'venue', value: 'Community Hall, 100 Main St, Lakeside' },
  { key: 'tournament_start', value: '2027-01-28' }, { key: 'tournament_end', value: '2027-01-30' },
  { key: 'judge_signup_url', value: 'https://example.org/lakeside-signup' },
]).values;

test('GuideLibrary: every row is usable, so none is silently dropped from the Guide', () => {
  const g = Content.guide([], [], SAMPLE);
  assert.equal(g.scripts.length, GuideLibrary.scripts.length);
  assert.equal(g.resources.length, GuideLibrary.resources.length);
  assert.equal(new Set(GuideLibrary.scripts.map((s) => s.id)).size, GuideLibrary.scripts.length);
  assert.equal(new Set(GuideLibrary.resources.map((r) => r.id)).size, GuideLibrary.resources.length);
  for (const k of Content.KINDS) assert.ok(g.scripts.some((s) => s.kind === k), `no ${k} rows`);
  for (const c of Content.CATEGORIES) assert.ok(g.resources.some((r) => r.category === c), `no ${c} rows`);
});

test('GuideLibrary: only the allowed tags, https links, and no unfilled sample-post placeholders', () => {
  for (const s of GuideLibrary.scripts) {
    for (const m of s.html.matchAll(/<\/?([a-z0-9]+)/gi)) {
      assert.ok(['p', 'br', 'b', 'i', 'u', 'ul', 'li', 'h4', 'a'].includes(m[1].toLowerCase()), `${s.id}: <${m[1]}>`);
    }
    for (const m of s.html.matchAll(/href="([^"]*)"/g)) assert.match(m[1], /^(https:\/\/|\{(signup|tournament)_link\}$)/, `${s.id}: ${m[1]}`);
    for (const m of (s.title + s.subject + s.html).matchAll(/\{([a-z_]+)\}/g)) {
      assert.ok(Object.keys(Content.placeholders(SAMPLE)).includes(m[1]), `${s.id}: unknown placeholder {${m[1]}}`);
    }
    assert.doesNotMatch(s.html, /\[(Location|Dates|link)\]/, s.id);
    assert.doesNotMatch(s.html, /docs\.google\.com\/document\//, `${s.id}: unreviewed Google Doc link`);
    assert.doesNotMatch(s.html, /\(\d{3}\)\s*\d{3}-\d{4}|\b\d{3}-\d{3}-\d{4}\b/, `${s.id}: phone number`);
    assert.doesNotMatch(s.html, /@(?!ncfca\.org)[a-z0-9-]+\.[a-z]/i, `${s.id}: personal email`);
  }
});

test('GuideLibrary: subjects and key lines match the club docs, filled from Settings', () => {
  const by = Object.fromEntries(Content.guide([], [], SAMPLE).scripts.map((s) => [s.id, s]));
  assert.equal(by['sl-email-individual'].subject, 'Volunteer Opportunity  - NCFCA Lakeside Qualifier at Community Hall, January 28 - 30, 2027');
  assert.equal(by['sl-email-financial'].subject, 'Volunteer Opportunity – NCFCA Lakeside Qualifier at Community Hall on January 28 - 30, 2027');
  assert.match(by['sl-text-invite'].html, /^<p>Hello! Our family is participating in a speech and debate competition at Community Hall from January 28 - 30, 2027\./);
  assert.match(by['sl-social-sample'].html, /coming to Community Hall on January 28 - 30, 2027, and we need community judges!/);
  assert.match(by['sl-social-sample'].html, /href="https:\/\/example\.org\/lakeside-signup">https:\/\/example\.org/);
  assert.match(by['sl-email-individual'].html, /Judge Recruitment Lead, Jordan Avery at judges@lakeside\.example\.org\./);
  assert.match(by['sl-email-financial'].html, /• Location: Community Hall, 100 Main St, Lakeside<\/p>/);
  for (const s of Object.values(by)) assert.doesNotMatch(s.title + s.subject + s.html, /\{[a-z_]+\}/, `${s.id}: a placeholder wasn't filled`);
  assert.match(by['sl-prayer'].html, /Colossians 4:3-4 NIV/);
});

test('Content.fill: another club\u2019s settings fill every starter script and link, escaped for HTML', () => {
  const other = Schema.parseConfig([
    { key: 'club_short_name', value: 'LPSD' }, { key: 'lead_name', value: 'Pat O\u2019Neil & Co' },
    { key: 'contact_email', value: 'judges@example.org' }, { key: 'tournament_name', value: 'Fargo Open' },
    { key: 'venue', value: 'Hope Hall, 1 Main St, Fargo, ND' }, { key: 'tournament_start', value: '2027-02-27' },
    { key: 'tournament_end', value: '2027-03-01' }, { key: 'judge_signup_url', value: 'https://example.org/signup' },
    { key: 'tournament_url', value: 'https://example.org/fargo' },
  ]).values;
  const g = Content.guide([], [], other);
  const all = g.scripts.map((s) => s.title + s.subject + s.html).join('') + g.resources.map((r) => r.title + r.url).join('');
  assert.doesNotMatch(all, /Shaun|MoorheadJudges|Salem|January 28|8a24785a|moorhead|\{[a-z_]+\}/i);
  const by = Object.fromEntries(g.scripts.map((s) => [s.id, s]));
  assert.equal(by['sl-email-financial'].subject, 'Volunteer Opportunity – NCFCA Fargo Open at Hope Hall on February 27 - March 1, 2027');
  assert.match(by['sl-email-individual'].html, /Lead, Pat O\u2019Neil &amp; Co at judges@example\.org\./);
  assert.equal(g.resources.find((r) => r.id === 'res-signup').url, 'https://example.org/signup');
  assert.equal(g.resources.find((r) => r.id === 'res-tournament').url, 'https://example.org/fargo');
  assert.match(by['sl-text-invite'].html, /<a href="https:\/\/example\.org\/fargo">Fargo Open<\/a>/);
  assert.equal(g.resources.find((r) => r.id === 'res-signup').title, 'Judge sign-up for Fargo Open');
  // A row an admin typed with a placeholder is filled too; an unknown one is left as typed.
  const typed = Content.guide([{ id: 'x', kind: 'text', title: 'Hi', subject: '', html: '<p>Ask {lead_name} or {nope}</p>', active: 'TRUE' }], [], other);
  assert.equal(typed.scripts[0].html, '<p>Ask Pat O\u2019Neil &amp; Co or {nope}</p>');
  // Without settings, nothing is filled (the text shows as typed).
  assert.match(Content.guide([], []).scripts.find((s) => s.id === 'sl-text-invite').html, /\{venue_name\}/);
});

test('Content.dateRange: one day, same month, across months and years', () => {
  assert.equal(Content.dateRange('2027-01-28', '2027-01-30'), 'January 28 - 30, 2027');
  assert.equal(Content.dateRange('2027-01-30', '2027-02-01'), 'January 30 - February 1, 2027');
  assert.equal(Content.dateRange('2026-12-30', '2027-01-01'), 'December 30, 2026 - January 1, 2027');
  assert.equal(Content.dateRange('2027-01-28', '2027-01-28'), 'January 28, 2027');
  assert.equal(Content.dateRange('', ''), '');
  assert.equal(Content.dateRange('2027-13-01', '2027-13-03'), ''); // an unreal start: {dates} shows as typed
  assert.equal(Content.dateRange('2027-01-28', '2027-00-15'), 'January 28, 2027'); // an unreal end: the start alone
  assert.equal(Content.dateRange('2027-02-01', '2027-01-28'), 'February 1, 2027'); // an end before the start
  assert.match(Content.guide([], [], { ...SAMPLE, tournament_start: '2027-02-30' }).scripts[0].html, /\{dates\}/);
});
