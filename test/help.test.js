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

test('help words: every marked button or heading exists in the app', () => {
  const html = read('help.html');
  const app = read('index.html');
  for (const m of html.matchAll(/data-ui="([\w-]+)"/g)) assert.match(app, new RegExp(`id="${m[1]}"`), `no element with id ${m[1]}`);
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
