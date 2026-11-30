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
  assert.ok(g.scripts.every((s) => s.text && !/[<>]/.test(s.text)));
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

test('Content.toPlain: keeps line breaks, bullets list items, shows links, and decodes entities', () => {
  const html = '<h4>Opening</h4><p>Hi <b>there</b> &amp; welcome.<br>Line two</p><ul><li>One</li><li>Two</li></ul>' +
    '<p><a href="https://ncfca.org/judge">NCFCA.org/judge</a> <a href="https://youtu.be/x">https://youtu.be/x</a></p>';
  assert.equal(Content.toPlain(html),
    'Opening\nHi there & welcome.\nLine two\n\n• One\n• Two\n\nNCFCA.org/judge (https://ncfca.org/judge) https://youtu.be/x');
  assert.equal(Content.toPlain('Plain\n\n\n\ntext'), 'Plain\n\ntext');
});

test('Content.toPlain: copies only what the Guide shows (PR #14 review)', () => {
  assert.equal(Content.toPlain('<p>Hi</p><script>evil()</script><style>p{}</style><svg><script>x()</script></svg><math>m</math>'), 'Hi');
  assert.equal(Content.toPlain('<a href="javascript:alert(1)">unsafe</a> <a href=\'http://ncfca.org\'>plain</a>'), 'unsafe plain');
  assert.equal(Content.toPlain('<a href="https://ncfca.org/judge?a=1&amp;b=2">Judge</a>'), 'Judge (https://ncfca.org/judge?a=1&b=2)');
  assert.equal(Content.toPlain('takes < 3 hours and > 1 hour &amp;lt;b&amp;gt;'), 'takes < 3 hours and > 1 hour &lt;b&gt;');
  assert.equal(Content.toPlain('Keep<!-- note --> this<iframe>and not this'), 'Keep this');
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

// Phase 1e-2: the club's library (src/shared/guide-library.js), copied from the 2027 Moorhead docs.
const GuideLibrary = require('../src/shared/guide-library.js');

test('GuideLibrary: every row is usable, so none is silently dropped from the Guide', () => {
  const g = Content.guide([], []);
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
    for (const m of s.html.matchAll(/href="([^"]*)"/g)) assert.match(m[1], /^https:\/\//, `${s.id}: ${m[1]}`);
    assert.doesNotMatch(s.html, /\[(Location|Dates|link)\]/, s.id);
    assert.doesNotMatch(s.html, /\(\d{3}\)\s*\d{3}-\d{4}|\b\d{3}-\d{3}-\d{4}\b/, `${s.id}: phone number`);
    assert.doesNotMatch(s.html, /@(?!ncfca\.org)[a-z0-9-]+\.[a-z]/i, `${s.id}: personal email`);
  }
});

test('GuideLibrary: subjects and key lines match the club docs exactly', () => {
  const by = Object.fromEntries(GuideLibrary.scripts.map((s) => [s.id, s]));
  assert.equal(by['sl-email-individual'].subject, 'Volunteer Opportunity  - NCFCA Moorhead Qualifier at Salem Church, January 28 - 30, 2027');
  assert.equal(by['sl-email-financial'].subject, 'Volunteer Opportunity – NCFCA Moorhead Qualifier at Salem Church on January 28 - 30, 2027');
  assert.match(Content.toPlain(by['sl-text-invite'].html), /^Hello! Our family is participating in a speech and debate competition in Moorhead at Salem Church/);
  assert.match(Content.toPlain(by['sl-social-sample'].html), /coming to Moorhead, MN on January 28-30, 2027, and we need community judges!/);
  assert.match(Content.toPlain(by['sl-prayer'].html), /Colossians 4:3-4 NIV/);
});
