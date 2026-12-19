// The "How to use the hub" screen: helpPage returns the fixed words and pictures, and the words stay plain HTML.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createEnv } = require('./helpers/fake-apps-script.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'client', f), 'utf8');

test('helpPage: returns the help words and pictures without sign-in', () => {
  const env = createEnv();
  env.context.HtmlService.createHtmlOutputFromFile = (name) => ({ getContent: () => (name === 'client/help' ? '<p>Help</p>' : '{"code":"ffd8"}') });
  assert.deepEqual(JSON.parse(JSON.stringify(env.context.helpPage())), { ok: true, html: '<p>Help</p>', shots: { code: 'ffd8' } });
});

test('helpPage: a broken pictures file still returns the words', () => {
  const env = createEnv();
  env.context.HtmlService.createHtmlOutputFromFile = (name) => ({ getContent: () => (name === 'client/help' ? '<p>Help</p>' : 'not json') });
  const r = env.context.helpPage();
  assert.equal(r.ok, true);
  assert.equal(r.html, '<p>Help</p>');
  assert.deepEqual(JSON.parse(JSON.stringify(r.shots)), {});
});

test('help words: plain HTML only, no scripts, styles, handlers, or links', () => {
  const html = read('help.html');
  assert.doesNotMatch(html, /<script|<style|<iframe|<a\b|\son\w+\s*=|javascript:|<\?/i);
  assert.match(html, /data-help="signin"/);
});

test('help pictures: every picture the words use exists, as lowercase-hex JPEG', () => {
  const html = read('help.html');
  const shots = JSON.parse(read('help-shots.html'));
  const used = [...html.matchAll(/data-shot="([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(used.length > 0);
  for (const name of used) {
    assert.match(shots[name] || '', /^ffd8(?:[0-9a-f]{2})+$/, `picture "${name}" is missing or not a JPEG`);
  }
});

// Words in <b data-ui="id"> must read exactly like that element in the app, so a renamed button can't leave the help
// saying the old name. Curly quotes, entities and spacing don't count as differences.
function plain(s) {
  return s.replace(/&amp;/g, '&').replace(/&rsquo;|\u2019/g, "'").replace(/&hellip;/g, '\u2026').replace(/&#8209;/g, '-')
    .replace(/\s+/g, ' ').trim();
}

test('help words: every marked button or heading reads exactly as it does in the app', () => {
  const html = read('help.html').replace(/<!--[\s\S]*?-->/g, '');
  const app = read('index.html').replace(/<!--[\s\S]*?-->/g, ''); // a commented-out old button never counts
  const marked = [...html.matchAll(/<b data-ui="([\w-]+)">([^<]*)<\/b>/g)];
  assert.ok(marked.length > 0);
  assert.equal(marked.length, [...html.matchAll(/data-ui="/g)].length, 'a data-ui mark must hold only plain words');
  for (const [, id, words] of marked) {
    const el = app.match(new RegExp(`\\sid="${id}"[^>]*>([^<]*)<`));
    assert.ok(el, `help.html marks "${plain(words)}" as id ${id}, but the app has no element with that id`);
    assert.equal(plain(el[1]), plain(words), `help.html says "${plain(words)}" but the app's ${id} says "${plain(el[1])}". ` +
      'Update the help words (src/client/help.html) and retake the pictures (node scripts/help-shots.mjs).');
  }
});

test('help words: every part says who sees it, and the quick start is there to print', () => {
  const html = read('help.html');
  const parts = [...html.matchAll(/data-help="([^"]*)"/g)].map((m) => m[1]);
  // Every top-level element says who sees it (an untagged part would stay hidden on screen).
  const top = html.replace(/<!--[\s\S]*?-->/g, '').match(/^<(?!\/)[a-z]+[^>]*>/gm) || [];
  assert.ok(top.length > 0);
  for (const tag of top) assert.match(tag, /\sdata-help="[a-z]+"/, `top-level element without data-help: ${tag}`);
  for (const p of parts) assert.ok(['signin', 'start', 'recruit', 'parent', 'admin', 'faq'].includes(p), `unknown part ${p}`);
  for (const p of ['signin', 'parent', 'admin', 'faq']) assert.ok(parts.includes(p), `missing part ${p}`);
  assert.match(html, /id="help-quick"/);
});

test('help words: Settings spots name only settings the app fills, and no club contact is typed in', () => {
  const html = read('help.html').replace(/<!--[\s\S]*?-->/g, '');
  const KNOWN = ['club_short_name', 'club_full_name', 'lead_name', 'lead_phone', 'lead_email'];
  const keys = [...html.matchAll(/data-cfg(?:-if)?="([\w-]+)"/g)].map((m) => m[1]);
  assert.ok(keys.includes('lead_email') && keys.includes('lead_phone'));
  for (const k of keys) assert.ok(KNOWN.includes(k), `help.html uses data-cfg "${k}", which the app doesn't fill`);
  assert.doesNotMatch(html, /@[a-z0-9-]+\.[a-z]|\d{3}-\d{3}-\d{4}|MACC|Moorhead|Shaun/i, 'club names and contact details come from Settings');
});

// doGet: the page title and header name the club from Settings, and still open if the sheet can't be read.
function fakeTemplate(env) {
  const seen = {};
  env.context.HtmlService.createTemplateFromFile = () => {
    const page = {
      evaluate: () => {
        seen.clubShort = page.clubShort;
        seen.tournament = page.tournament;
        seen.when = page.tournamentWhen;
        seen.signupUrl = page.signupUrl;
        const out = { setTitle: (t) => { seen.title = t; return out; }, addMetaTag: () => out };
        return out;
      }
    };
    return page;
  };
  return seen;
}

test('doGet: title and header use the club short name from Settings', () => {
  const env = createEnv();
  env.runSetup();
  const seen = fakeTemplate(env);
  env.context.doGet();
  assert.equal(seen.title, 'Our club Judge Hub'); // the starter settings
  assert.equal(seen.clubShort, 'Our club ');
  assert.equal(seen.tournament, 'Our qualifier');
  assert.equal(seen.when, 'January 28\u201330, 2027 \u00b7 Our tournament venue');
  assert.equal(seen.signupUrl, 'https://ncfca.org/judge/');
  env.context.Db.update('Config', 'key', 'club_short_name', { value: 'LPSD' }, { all: true });
  env.context.Db.clearConfigCache();
  env.context.Db.update('Config', 'key', 'tournament_name', { value: 'Fargo Open' }, { all: true });
  env.context.Db.update('Config', 'key', 'tournament_start', { value: '2027-02-27' }, { all: true });
  env.context.Db.update('Config', 'key', 'tournament_end', { value: '2027-03-01' }, { all: true });
  env.context.Db.update('Config', 'key', 'venue', { value: 'Hope Hall, Fargo' }, { all: true });
  env.context.Db.update('Config', 'key', 'judge_signup_url', { value: 'https://example.org/signup' }, { all: true });
  env.context.Db.clearConfigCache();
  env.context.doGet();
  assert.equal(seen.title, 'LPSD Judge Hub');
  assert.equal(seen.tournament, 'Fargo Open');
  assert.equal(seen.when, 'February 27\u2013March 1, 2027 \u00b7 Hope Hall, Fargo');
  assert.equal(seen.signupUrl, 'https://example.org/signup');
});

test('doGet: if Settings can\u2019t be read, the page still opens as plain "Judge Hub"', () => {
  const env = createEnv();
  const seen = fakeTemplate(env);
  env.context.Db.config = () => { throw new Error('sheet unavailable'); };
  env.context.doGet();
  assert.equal(seen.title, 'Judge Hub');
  assert.equal(seen.clubShort, '');
  assert.equal(seen.tournament, '');
  assert.equal(seen.signupUrl, 'https://ncfca.org/judge/');
});

test('app page: no club\u2019s tournament, dates, numbers or sign-up link is typed in (they come from Settings)', () => {
  const app = read('index.html');
  assert.doesNotMatch(app, /Moorhead|Salem Church|MACC|Shaun|8a24785a|>356<|>380<|Club target: 380|Pace to reach 356/);
});

test('deployed code names no club or person: every club detail comes from Settings', () => {
  const root = path.join(__dirname, '..', 'src');
  const files = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p); else if (/\.(js|html|json)$/.test(e.name)) files.push(p);
    }
  })(root);
  assert.ok(files.length > 20);
  for (const f of files) {
    // Case-sensitive MACC: the browser storage names ("macc.theme") are never shown.
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /\bMACC\b|[Mm]oorhead|Shaun|Carlson|Salem Church|446-8898|8a24785a/, path.relative(root, f));
  }
});

test('app page: the slot-need tick on the progress bar waits for real numbers (no club\u2019s ratio typed in)', () => {
  const app = read('index.html');
  assert.match(app, /id="meter-need" hidden>/);
  assert.doesNotMatch(app, /meter-need"[^>]*left:\s*\d/);
});
