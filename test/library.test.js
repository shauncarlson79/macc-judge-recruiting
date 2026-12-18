'use strict';
// Tests for the template library and members' own copies (src/shared/library.js, src/server/admin-library.js,
// src/server/content.js). Every person here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const Library = require('../src/shared/library.js');
const GuideLibrary = require('../src/shared/guide-library.js');
const { createEnv } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const msg = (r) => (r.ok ? 'ok' : r.message);

test('cleanHtml: keeps only the Guide tags and https links, with no other attributes', () => {
  assert.equal(Library.cleanHtml('<p class="x" onclick="evil()">Hi <strong>there</strong> <em>you</em></p>'), '<p>Hi <b>there</b> <i>you</i></p>');
  assert.equal(Library.cleanHtml('<p>a<script>alert(1)</script>b<style>p{}</style></p>'), '<p>ab</p>');
  assert.equal(Library.cleanHtml('<a href="https://ncfca.org/judge" onclick="x">NCFCA</a>'), '<a href="https://ncfca.org/judge">NCFCA</a>');
  assert.equal(Library.cleanHtml('<a href="javascript:alert(1)">x</a><a href="http://x.example">y</a>'), '<a>x</a><a>y</a>');
  assert.equal(Library.cleanHtml('<img src=x onerror=alert(1)><div>t</div><br/><BR>'), 't<br><br>');
  assert.equal(Library.cleanHtml('<ul><li>one</li></ul><h4>Tip</h4><u>u</u>'), '<ul><li>one</li></ul><h4>Tip</h4><u>u</u>');
  assert.equal(Library.cleanHtml('a <iframe src="https://x.example"></iframe> b'), 'a  b');
});

const SCRIPTS = [{ id: 'sl-a', kind: 'text', title: 'Text', subject: '', html: '<p>Hello</p>', version: '2', sort: '1', active: 'TRUE' },
  { id: 'sl-b', kind: 'email', title: 'Email', subject: 'Judge?', html: '<p>Hi</p>', version: '1', sort: '2', active: 'FALSE' }];

test('checkScript: kind, title, words and length are checked; a change to the words bumps the version', () => {
  const added = Library.checkScript({ kind: 'email', title: ' Invite ', subject: 'Judge for us', html: '<p>Please <b>judge</b></p>' }, SCRIPTS);
  assert.deepEqual([added.isNew, added.value.version, added.value.sort, added.value.title, added.value.active], [true, '1', '3', 'Invite', 'TRUE']);
  assert.match(msg(Library.checkScript({ kind: 'fax', title: 'x', html: '<p>x</p>' }, SCRIPTS)), /what kind/);
  assert.match(msg(Library.checkScript({ kind: 'text', title: '', html: '<p>x</p>' }, SCRIPTS)), /title/);
  assert.match(msg(Library.checkScript({ kind: 'text', title: 'x', html: '<p> </p><script>x</script>' }, SCRIPTS)), /enter the script/);
  assert.match(msg(Library.checkScript({ kind: 'text', title: 'x', html: '<p>' + 'a'.repeat(20001) + '</p>' }, SCRIPTS)), /too long/);
  assert.match(msg(Library.checkScript({ id: 'sl-nope', kind: 'text', title: 'x', html: '<p>x</p>' }, SCRIPTS)), /wasn’t found/);
  assert.equal(Library.checkScript({ id: 'sl-a', kind: 'text', title: 'Text', html: '<p>Hello there</p>' }, SCRIPTS).value.version, '3');
  const more = [...SCRIPTS, { id: 'sl-c', kind: 'visit', title: 'Visit', html: '<p>Hi</p>', version: '1', sort: '3', active: 'TRUE' }];
  const retired = Library.checkScript({ id: 'sl-a', kind: 'text', title: 'Text', html: '<p>Hello</p>', active: false }, more).value;
  assert.deepEqual([retired.version, retired.active], ['2', 'FALSE']); // retiring alone doesn't change the words
  assert.equal(Library.checkScript({ id: 'sl-b', kind: 'email', title: 'Email', subject: 'Judge?', html: '<p>Hi</p>' }, SCRIPTS).value.active, 'FALSE'); // left out: stays retired
});

// PR #24 review fixes.
test('cleanHtml: only an attribute named exactly href counts, in either kind of quotes', () => {
  assert.equal(Library.cleanHtml('<a data-href="https://evil.example" href="https://ncfca.org/judge">x</a>'), '<a href="https://ncfca.org/judge">x</a>');
  assert.equal(Library.cleanHtml("<a href='https://ncfca.org/judge'>x</a>"), '<a href="https://ncfca.org/judge">x</a>');
  assert.equal(Library.cleanHtml('<a data-href="https://evil.example">x</a>'), '<a>x</a>');
});

test('checkScript and checkResource: the Guide\'s own rules for "in use" and old kinds; spaces never bump the version', () => {
  const hand = [{ id: 'sl-h', kind: 'Script', title: 'Typed by hand', subject: '', html: '<p>Hi</p>', version: '1', active: '' },
    { id: 'sl-z', kind: 'text', title: 'Other', html: '<p>x</p>', version: '1', active: 'TRUE' }];
  const kept = Library.checkScript({ id: 'sl-h', kind: 'text', title: 'Typed by hand', html: '\n<p>Hi</p>\n ' }, hand);
  assert.deepEqual([kept.value.active, kept.value.version, kept.changed], ['TRUE', '1', false]); // blank active = in use; 'Script' = text
  assert.equal(Library.checkScript({ id: 'sl-h', kind: 'template', title: 'Typed by hand', html: '<p>Hi</p>' }, hand).value.kind, 'email');
  // The last row in use can't be retired (the Guide would quietly go back to the starters).
  const one = [{ id: 'sl-1', kind: 'text', title: 'Only', html: '<p>x</p>', active: 'TRUE' }, { id: 'sl-2', kind: 'text', title: 'Old', html: '<p>y</p>', active: 'FALSE' }];
  assert.match(msg(Library.checkScript({ id: 'sl-1', kind: 'text', title: 'Only', html: '<p>x</p>', active: false }, one)), /at least one script/);
  const links = [{ id: 'res-1', title: 'A', url: 'https://a.example', category: 'link', audience: 'public', active: 'TRUE' }];
  assert.match(msg(Library.checkResource({ id: 'res-1', title: 'A', url: 'https://a.example', category: 'link', audience: 'public', active: false }, links)), /at least one link/);
  // Ties in sort keep sheet order, like the Library screen and the Guide.
  const tied = [{ id: 'z', title: 'Zebra', sort: '' }, { id: 'a', title: 'Apple', sort: '' }];
  assert.deepEqual(Library.moveRow(tied, 'z', 'down').map((o) => o.id), ['a', 'z']);
});

// PR #24 follow-up review fixes.
test('cleanHtml stays quick on many unclosed tags; oversized text is refused before cleaning', () => {
  const start = Date.now();
  assert.equal(Library.cleanHtml('<p>keep</p>' + '<script>'.repeat(10000)), '<p>keep</p>'); // the rest is dropped, as a browser would
  assert.ok(Date.now() - start < 200, `took ${Date.now() - start} ms`);
  assert.equal(Library.cleanHtml('a<SCRIPT>x</ScRiPt>b<svg><circle/></svg>c'), 'abc');
  assert.match(msg(Library.checkCopy('<script>'.repeat(10001))), /too long/);
  assert.match(msg(Library.checkScript({ kind: 'text', title: 'x', html: 'a'.repeat(80001) }, [])), /too long/);
  const Content = require('../src/shared/content.js');
  assert.equal(Content.kindOf('constructor'), 'constructor'); // a plain string, never a built-in
  assert.equal(Content.kindOf(' Template '), 'email');
});

test('cleanHtml reads tag names exactly and stays quick on any input up to the size limit (PR #24 follow-up 2)', () => {
  assert.equal(Library.cleanHtml('<p>Hi</p><svg-icon /><p>Please judge</p>'), '<p>Hi</p><p>Please judge</p>');
  assert.equal(Library.cleanHtml('<form-row><p>Details</p></form-row>'), '<p>Details</p>');
  assert.equal(Library.cleanHtml('<form><form-footer></form-footer><p>Hidden</p></form><p>After</p>'), '<p>After</p>');
  assert.equal(Library.cleanHtml('<script>var s = "</scriptx>"; alert(1);</script><p>Hi</p>'), '<p>Hi</p>');
  assert.equal(Library.cleanHtml('<svg><svg></svg>inner</svg><p>x</p><svg/><p>y</p>'), '<p>x</p><p>y</p>');
  assert.equal(Library.cleanHtml('<a  href = https://ncfca.org/judge>x</a><p:x>y</p:x><!-- c -->z'), '<a href="https://ncfca.org/judge">x</a>yz');
  const start = Date.now();
  ['<' + ' '.repeat(79998) + '>', '<a' + ' x'.repeat(39998) + '>', '<p' + '/'.repeat(79997) + '>', '<'.repeat(80000)].forEach((h) => Library.cleanHtml(h));
  assert.ok(Date.now() - start < 300, `took ${Date.now() - start} ms`);
});

test('cleanHtml reads text like a browser: bare <, comments, raw-text blocks, self-closing svg (PR #24 follow-up 3)', () => {
  assert.equal(Library.cleanHtml('<p>Takes < 3 hours</p><p>Next</p>'), '<p>Takes &lt; 3 hours</p><p>Next</p>');
  assert.equal(Library.cleanHtml('<script>if (a < b) {}</script><p>Keep me</p>'), '<p>Keep me</p>');
  assert.equal(Library.cleanHtml('< <script>alert(1)</script>'), '&lt; ');
  assert.equal(Library.cleanHtml('<svg><svg/></svg><p>After</p>'), '<p>After</p>');
  assert.equal(Library.cleanHtml('<script>var s = "<script>";</script><p>After</p>'), '<p>After</p>');
  assert.equal(Library.cleanHtml('<style>/* <style> */</style><p>After</p>'), '<p>After</p>');
  assert.equal(Library.cleanHtml('<!-- <p>old draft</p> --><p>Real</p>'), '<p>Real</p>');
  assert.equal(Library.cleanHtml('<!--[if gte mso 9]><xml><w:View>Normal</w:View></xml><![endif]--><p>Real</p>'), '<p>Real</p>');
  const start = Date.now();
  ['<script>' + '</scriptx>'.repeat(7000), '<!--'.repeat(20000), '<svg>'.repeat(16000), '<p' + '/'.repeat(79997) + '>'].forEach((h) => Library.cleanHtml(h));
  assert.ok(Date.now() - start < 300, `took ${Date.now() - start} ms`);
});

test('cleanHtml: quoted attribute values never end a tag; raw-text blocks inside blocked ones are skipped (PR #24 extra review)', () => {
  assert.equal(Library.cleanHtml('<a title="Step 1 > Step 2" href="https://ncfca.org/judge">Sign up</a>'), '<a href="https://ncfca.org/judge">Sign up</a>');
  assert.equal(Library.cleanHtml('<svg title="/>"><p>Hidden</p></svg><p>Real</p>'), '<p>Real</p>');
  assert.equal(Library.cleanHtml('<script data-x="> </script>"><p>Leak</p></script><p>Real</p>'), '<p>Real</p>');
  assert.equal(Library.cleanHtml('<iframe srcdoc="<p>a</p><iframe></iframe>">fallback</iframe><p>Real</p>'), '<p>Real</p>');
  assert.equal(Library.cleanHtml('<form><script>var h = "</form><p>Hidden</p>";</script><p>Form body</p></form><p>Real</p>'), '<p>Real</p>');
  assert.equal(Library.cleanHtml('<template><style>/* </template> */ .x{}</style><p>Hidden</p></template><p>Real</p>'), '<p>Real</p>');
  assert.equal(Library.cleanHtml('<p>5 > 3</p>'), '<p>5 > 3</p>');
  const start = Date.now();
  ['<a' + ' x="'.repeat(20000) + '>', '<a' + ' ='.repeat(40000) + '>', '<form>' + '<script>'.repeat(10000)].forEach((h) => Library.cleanHtml(h));
  assert.ok(Date.now() - start < 300, `took ${Date.now() - start} ms`);
});

test('cleanHtml only removes what isn\'t allowed and never restructures, so cleaning twice changes nothing (PR #25 review)', () => {
  // Paragraphs from the editor are tidied in the browser before saving; the server just drops the div tags.
  assert.equal(Library.cleanHtml('<p>Hello</p><div>World</div>'), '<p>Hello</p>World');
  ['<p>One<br>two</p><ul><li>a</li></ul><h4>T</h4><p><b>B</b> <a href="https://ncfca.org/judge">l</a></p>', '<p>&lt; 3</p>'].forEach((h) => {
    assert.equal(Library.cleanHtml(h), h);
    assert.equal(Library.cleanHtml(Library.cleanHtml(h)), Library.cleanHtml(h));
  });
});

test('checkResource and moveRow: https links, known categories and audiences, and moves within the list', () => {
  const ok = Library.checkResource({ title: 'Flyer', url: 'https://docs.example.com/f', category: 'printable', audience: 'members' }, []);
  assert.deepEqual([ok.isNew, ok.value.sort, ok.value.audience], [true, '1', 'members']);
  assert.match(msg(Library.checkResource({ title: 'x', url: 'http://x.example', category: 'video', audience: 'public' }, [])), /https/);
  assert.match(msg(Library.checkResource({ title: 'x', url: 'https://x.example', category: 'podcast', audience: 'public' }, [])), /category/);
  assert.match(msg(Library.checkResource({ title: 'x', url: 'https://x.example', category: 'video', audience: 'everyone' }, [])), /who can see/);
  assert.match(msg(Library.checkResource({ title: '<b>x</b>', url: 'https://x.example', category: 'video', audience: 'public' }, [])), /title/);
  assert.deepEqual(Library.moveRow(SCRIPTS, 'sl-b', 'up').map((o) => o.id + ':' + o.sort), ['sl-b:1', 'sl-a:2']);
  assert.deepEqual(Library.moveRow(SCRIPTS, 'sl-a', 'up'), []);
});

function setupEnv() {
  const env = createEnv();
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  [
    { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
    { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
    { id: 'r-pb', email: 'other@example.com', first_name: 'Quinn', last_initial: 'Q', role: 'parent', family_id: 'fam-b', is_student: 'FALSE', active: 'TRUE' },
  ].forEach((r) => env.context.Db.append('Roster', r));
  env.context.authNow_ = () => Date.UTC(2026, 10, 30, 18, 0, 0);
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}

test('libraryData and librarySave: admins only; the first save copies every starter row, then edits one', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.libraryData('bad')), { ok: false, signedIn: false });
  const pat = env.signIn('parent@example.com');
  assert.match(env.context.libraryData(pat).message, /Only an admin/);
  assert.match(env.context.librarySave(pat, { kind: 'resource', title: 'x', url: 'https://x.example', category: 'link', audience: 'public' }).message, /Only an admin/);
  const t = env.signIn('admin@example.com');
  const d = plain(env.context.libraryData(t));
  assert.deepEqual(d.starters, { scripts: true, resources: true });
  assert.equal(d.scripts.length, GuideLibrary.scripts.length);
  const first = GuideLibrary.scripts[0];
  const r = plain(env.context.librarySave(t, { kind: 'script', id: first.id, kind_of: first.kind, title: 'Short text', subject: '', html: '<p>Can you judge?</p>' }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.starters, { scripts: false, resources: true }); // links untouched until one is saved
  assert.equal(env.context.Db.readTable('ScriptLibrary').length, GuideLibrary.scripts.length); // all starters kept, none added twice
  const edited = r.scripts.find((s) => s.id === first.id);
  assert.deepEqual([edited.title, edited.version], ['Short text', '2']);
  const guide = plain(env.context.memberContent(pat)).guide;
  assert.equal(guide.scripts.find((s) => s.id === first.id).title, 'Short text'); // members see it at once
  const log = env.context.Db.readTable('AuditLog').filter((a) => a.action === 'library_save');
  assert.deepEqual(log.map((a) => [a.actor_id, a.table, a.row_id, a.summary]), [['r-admin', 'ScriptLibrary', first.id, 'Changed a script']]);
});

test('librarySave: links are added, retired from the Guide, and moved; bad changes are refused and write nothing', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  const add = plain(env.context.librarySave(t, { kind: 'resource', title: 'Club flyer', url: 'https://docs.example.com/flyer', category: 'printable', audience: 'public' }));
  assert.ok(add.saved.startsWith('res-'));
  assert.equal(env.context.Db.readTable('Resources').length, GuideLibrary.resources.length + 1);
  const res = () => plain(env.context.memberContent(t)).guide.resources.map((x) => x.id);
  assert.ok(res().includes(add.saved));
  env.context.librarySave(t, { kind: 'resource', id: add.saved, title: 'Club flyer', url: 'https://docs.example.com/flyer', category: 'printable', audience: 'public', active: false });
  assert.ok(!res().includes(add.saved));
  const moved = plain(env.context.librarySave(t, { kind: 'move', table: 'Resources', id: GuideLibrary.resources[1].id, dir: 'up' }));
  assert.equal(moved.resources[0].id, GuideLibrary.resources[1].id);
  const before = env.context.Db.readTable('AuditLog').length;
  assert.match(env.context.librarySave(t, { kind: 'script', kind_of: 'text', title: 'x', html: '<script>x</script>' }).message, /enter the script/);
  assert.match(env.context.librarySave(t, { kind: 'move', table: 'Roster', id: 'r-admin', dir: 'up' }).message, /went wrong/);
  assert.equal(env.context.Db.readTable('AuditLog').length, before);
  const script = plain(env.context.librarySave(t, { kind: 'script', kind_of: 'email', title: 'New', subject: 'Hi', html: '<p onclick="x">Hello <a href="javascript:x">there</a></p>' }));
  assert.equal(script.scripts.find((s) => s.id === script.saved).html, '<p>Hello <a>there</a></p>'); // cleaned on the server
});

test('librarySave: unknown change types and refused first saves write nothing, not even the starters', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  assert.match(env.context.librarySave(t, { kind: 'other', table: 'ScriptLibrary', title: 'X', url: 'https://ncfca.org', category: 'link', audience: 'public' }).message, /went wrong/);
  assert.match(env.context.librarySave(t, { kind: 'resource', title: 'x', url: 'http://x.example', category: 'link', audience: 'public' }).message, /https/);
  assert.match(env.context.librarySave(t, { kind: 'move', table: 'Resources', id: GuideLibrary.resources[0].id, dir: 'up' }).message, /can’t move/);
  assert.equal(env.context.Db.readTable('ScriptLibrary').length, 0);
  assert.equal(env.context.Db.readTable('Resources').length, 0);
  assert.equal(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'library_save').length, 0);
  // A row typed into the sheet with a blank "active" cell is in use on both screens, and an edit keeps it in use.
  env.context.Db.append('ScriptLibrary', { id: 'sl-hand', kind: 'script', title: 'By hand', subject: '', html: '<p>Hi</p>', version: '1', sort: '1', active: '' });
  assert.deepEqual(plain(env.context.libraryData(t)).scripts.map((s) => [s.kind, s.active]), [['text', true]]);
  env.context.librarySave(t, { kind: 'script', id: 'sl-hand', kind_of: 'text', title: 'By hand, edited', html: '<p>Hi</p>' });
  assert.equal(env.context.Db.readTable('ScriptLibrary')[0].active, 'TRUE');
});

test('librarySave: a move writes only the rows whose order changes', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  env.context.librarySave(t, { kind: 'resource', title: 'Club flyer', url: 'https://docs.example.com/flyer', category: 'printable', audience: 'public' });
  const realUpdate = env.context.Db.update;
  let writes = 0;
  env.context.Db.update = (...args) => { writes++; return realUpdate(...args); };
  env.context.librarySave(t, { kind: 'move', table: 'Resources', id: GuideLibrary.resources[3].id, dir: 'up' });
  env.context.Db.update = realUpdate;
  assert.equal(writes, 2);
});

test('librarySave: an admin demoted just before the save runs is refused under the lock', () => {
  const env = setupEnv();
  const t = env.signIn('admin@example.com');
  const realLock = env.context.Db.withLock;
  env.context.Db.withLock = (fn) => { env.context.Db.withLock = realLock; env.context.Db.update('Roster', 'id', 'r-admin', { role: 'parent' }); return realLock(fn); };
  assert.match(env.context.librarySave(t, { kind: 'resource', title: 'x', url: 'https://x.example', category: 'link', audience: 'public' }).message, /Only an admin/);
  assert.equal(env.context.Db.readTable('Resources').length, 0);
});

test('myScriptSave: someone made inactive just before the save runs is refused under the lock', () => {
  const env = setupEnv();
  const pat = env.signIn('parent@example.com');
  const realLock = env.context.Db.withLock;
  env.context.Db.withLock = (fn) => { env.context.Db.withLock = realLock; env.context.Db.update('Roster', 'id', 'r-pa', { active: 'FALSE' }); return realLock(fn); };
  assert.deepEqual(plain(env.context.myScriptSave(pat, GuideLibrary.scripts[0].id, '<p>x</p>')), { ok: false, signedIn: false });
  assert.equal(env.context.Db.readTable('UserScripts').length, 0);
});

test('myScriptSave: each person keeps their own version, flagged when the original changes, and can go back', () => {
  const env = setupEnv();
  const pat = env.signIn('parent@example.com'), quinn = env.signIn('other@example.com'), admin = env.signIn('admin@example.com');
  const id = GuideLibrary.scripts[0].id;
  assert.deepEqual(plain(env.context.myScriptSave('bad', id, '<p>x</p>')), { ok: false, signedIn: false });
  const r = plain(env.context.myScriptSave(pat, id, '<p>Pat’s <b>own</b> words<script>x</script></p>'));
  assert.deepEqual(r.mine[id], { html: '<p>Pat’s <b>own</b> words</p>', outdated: false });
  assert.deepEqual(plain(env.context.memberContent(quinn)).mine, {}); // never anyone else's
  env.context.myScriptSave(quinn, id, '<p>Quinn’s words</p>');
  assert.equal(plain(env.context.memberContent(pat)).mine[id].html, '<p>Pat’s <b>own</b> words</p>');
  assert.equal(env.context.Db.readTable('UserScripts').length, 2);
  const id2 = GuideLibrary.scripts[1].id;
  env.context.myScriptSave(pat, id2, '<p>Pat’s second script</p>'); // a second script gets its own row
  env.context.myScriptSave(pat, id, '<p>Pat, take two</p>'); // updates Pat's row for this script only
  assert.equal(plain(env.context.memberContent(pat)).mine[id2].html, '<p>Pat’s second script</p>');
  env.context.myScriptSave(pat, id2, null);
  assert.equal(env.context.Db.readTable('UserScripts').length, 3); // Pat's two rows (one blanked) and Quinn's
  assert.equal(plain(env.context.memberContent(quinn)).mine[id].html, '<p>Quinn’s words</p>');
  // The club changes the original: Pat's version is flagged, not replaced.
  const s0 = GuideLibrary.scripts[0];
  env.context.librarySave(admin, { kind: 'script', id, kind_of: s0.kind, title: s0.title, subject: s0.subject, html: '<p>New club words</p>' });
  assert.deepEqual(plain(env.context.memberContent(pat)).mine[id], { html: '<p>Pat, take two</p>', outdated: true });
  // Going back to the club's version.
  const back = plain(env.context.myScriptSave(pat, id, null));
  assert.equal(back.mine[id], undefined);
  assert.equal(plain(env.context.memberContent(quinn)).mine[id].html, '<p>Quinn’s words</p>');
  assert.match(env.context.myScriptSave(pat, id, '<p> </p>').message, /empty/);
  // A duplicate row pasted into the sheet is updated too, so a reset really resets.
  env.context.myScriptSave(pat, id, '<p>Again</p>');
  env.context.Db.append('UserScripts', { roster_id: 'r-pa', script_id: id, html: '<p>Pasted twice</p>', based_on_version: '1' });
  env.context.myScriptSave(pat, id, null);
  assert.equal(plain(env.context.memberContent(pat)).mine[id], undefined);
  assert.match(env.context.myScriptSave(pat, 'sl-nope', '<p>x</p>').message, /isn’t in the Guide/);
});

test('myScriptSave: each save and each reset adds an AuditLog row that names the action, never the words', () => {
  const env = setupEnv();
  const pat = env.signIn('parent@example.com');
  const id = GuideLibrary.scripts[0].id;
  const before = env.context.Db.readTable('AuditLog').length;
  env.context.myScriptSave(pat, id, null); // nothing saved yet: changes nothing, so no row
  env.context.myScriptSave(pat, id, '<p>Call me at 555-0100</p>');
  env.context.myScriptSave(pat, id, null);
  assert.match(env.context.myScriptSave(pat, id, '<p> </p>').message, /empty/); // refused: no row
  const rows = env.context.Db.readTable('AuditLog').slice(before).map((r) => ({
    actor_id: r.actor_id, action: r.action, table: r.table, row_id: r.row_id, summary: r.summary
  }));
  assert.deepEqual(rows, [
    { actor_id: 'r-pa', action: 'my_script_save', table: 'UserScripts', row_id: id, summary: 'Saved own version' },
    { actor_id: 'r-pa', action: 'my_script_save', table: 'UserScripts', row_id: id, summary: 'Went back to the club version' }
  ]);
  assert.ok(env.context.Db.readTable('AuditLog').every((r) => !/555-0100/.test(JSON.stringify(r))));
});

test('links: exactly {signup_link} or {tournament_link} may stand in for an https link (filled from Settings)', () => {
  assert.equal(Library.cleanHtml('<p><a href="{signup_link}">Sign up</a></p>'), '<p><a href="{signup_link}">Sign up</a></p>');
  assert.equal(Library.cleanHtml('<p><a href="{tournament_link}">Page</a></p>'), '<p><a href="{tournament_link}">Page</a></p>');
  for (const bad of ['javascript:{signup_link}', '{signup_link}/x', ' {signup_link}x', '{other}', 'http://{signup_link}', '{SIGNUP_LINK}']) {
    assert.equal(Library.cleanHtml(`<p><a href="${bad}">x</a></p>`), '<p><a>x</a></p>', bad);
  }
  const ok = Library.checkResource({ title: 'Sign up', url: '{signup_link}', category: 'ncfca', audience: 'public' }, []);
  assert.equal(ok.ok, true);
  for (const bad of ['javascript:{signup_link}', '{signup_link}/x', '{other}']) {
    assert.equal(Library.checkResource({ title: 'Sign up', url: bad, category: 'ncfca', audience: 'public' }, []).ok, false, bad);
  }
  assert.equal(Library.checkCopy('<p><a href="javascript:{signup_link}">x</a></p>').value, '<p><a>x</a></p>');
});

test('myScriptSave: placeholders in a member\u2019s own copy are filled from Settings, like the club\u2019s scripts', () => {
  const env = setupEnv();
  const pat = env.signIn('parent@example.com');
  const id = GuideLibrary.scripts[0].id;
  env.context.myScriptSave(pat, id, '<p>Ask {lead_name} or <a href="{signup_link}">sign up</a></p>');
  const html = plain(env.context.memberContent(pat)).mine[id].html;
  assert.match(html, /^<p>Ask Shaun Carlson or <a href="https:\/\/myplace\.ncfca\.org\/set-judge-tournament\/[0-9a-f-]+">sign up<\/a><\/p>$/);
});
