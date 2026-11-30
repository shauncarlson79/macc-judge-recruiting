'use strict';
// The no-AI guard. NCFCA rule: no AI ever reviews judge, prospect, or roster
// data. This test fails CI if app code or scripts reference an AI service,
// call out to the network, or embed something that looks like a spreadsheet
// ID. Changing this file is a Tier 1 decision for the Owner.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SCAN = ['src', 'scripts'];
const EXT = new Set(['.js', '.mjs', '.html', '.json', '.gs']);

// Hosts the app may link to or load from. Anything else fails.
const ALLOWED_HOSTS = new Set([
  'ncfca.org', 'www.ncfca.org', 'myplace.ncfca.org',
  'www.youtube.com', 'youtu.be',
  'docs.google.com', 'drive.google.com',
  'fonts.googleapis.com', 'fonts.gstatic.com',
  'www.googleapis.com', // OAuth scope names in appsscript.json
  'www.w3.org', // SVG namespace
  'localhost',
]);

// The deploy script (only) may call Google's sign-in and Apps Script APIs. Owner decision, 2026-11-30 (PR 0c).
const DEPLOY_SCRIPT = path.join('scripts', 'deploy.mjs');
const DEPLOY_ONLY_HOSTS = new Set(['oauth2.googleapis.com', 'script.googleapis.com']);

// AI services and APIs, matched as whole words, case-insensitive.
const FORBIDDEN_WORDS = [
  'openai', 'chatgpt', 'gpt-4', 'gpt-5', 'anthropic', 'claude', 'gemini', 'bard',
  'generativelanguage', 'aiplatform', 'vertexai', 'copilot', 'huggingface',
  'cohere', 'mistral', 'llama', 'perplexity', 'replicate',
];

// Network calls from Apps Script are not needed; adding one is an Owner decision.
const FORBIDDEN_APIS = [/\bUrlFetchApp\b/, /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bnavigator\.sendBeacon\b/];

function filesUnder(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (EXT.has(path.extname(p))) out.push(p);
  }
  return out;
}

function checkLine(line, where, rel) {
  const problems = [];
  for (const m of line.matchAll(/\bhttps?:\/\/([a-z0-9.-]+)/gi)) {
    const host = m[1].toLowerCase();
    if (ALLOWED_HOSTS.has(host)) continue;
    if (rel === DEPLOY_SCRIPT && DEPLOY_ONLY_HOSTS.has(host)) continue;
    problems.push(`${where} host not allowed: ${host}`);
  }
  for (const w of FORBIDDEN_WORDS) {
    if (new RegExp(`\\b${w.replace(/[-]/g, '\\-')}\\b`, 'i').test(line)) problems.push(`${where} AI service word: ${w}`);
  }
  for (const re of FORBIDDEN_APIS) {
    if (re.test(line) && !rel.startsWith('scripts' + path.sep)) problems.push(`${where} network call: ${re}`);
  }
  if (/docs\.google\.com\/spreadsheets\//i.test(line)) problems.push(`${where} spreadsheet link`);
  // Google file IDs (usually 33 or 44 characters, mixed case with digits). Public Docs and Slides
  // links are allowed; spreadsheet IDs belong in Script Properties only. Every token is checked.
  const withoutDocLinks = line.replace(/docs\.google\.com\/(document|presentation)\/d\/[A-Za-z0-9_-]+/gi, '');
  for (const m of withoutDocLinks.matchAll(/(?:^|[^A-Za-z0-9_-])([A-Za-z0-9_-]{30,60})(?=$|[^A-Za-z0-9_-])/g)) {
    const token = m[1];
    if (/[0-9]/.test(token) && /[A-Z]/.test(token) && /[a-z]/.test(token)) {
      problems.push(`${where} looks like a file ID`);
      break;
    }
  }
  return problems;
}

function scan() {
  const problems = [];
  for (const root of SCAN) {
    for (const file of filesUnder(path.join(ROOT, root))) {
      const rel = path.relative(ROOT, file);
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        problems.push(...checkLine(line, `${rel}:${i + 1}`, rel));
      });
    }
  }
  return problems;
}

test('no AI services, network calls, or spreadsheet IDs in app code', () => {
  const problems = scan();
  assert.deepEqual(problems, [], `No-AI guard found problems:\n${problems.join('\n')}`);
});

// Synthetic violations prove the guard itself works. Fake IDs are built at runtime.
const fakeId = '1Bx' + 'iMV'.repeat(13) + 'Qz'; // 44 characters, mixed case with digits
const src = path.join('src', 'x.js');

test('guard catches AI hosts, AI names, and network calls', () => {
  const p = checkLine('UrlFetchApp.fetch("https://api.openai.com/v1")', 'x:1', src);
  assert.ok(p.some((s) => s.includes('host not allowed: api.openai.com')));
  assert.ok(p.some((s) => s.includes('AI service word: openai')));
  assert.ok(p.some((s) => s.includes('network call')));
});

test('guard catches a file ID anywhere on the line', () => {
  assert.equal(checkLine(`var id = '${fakeId}';`, 'x:1', src).length, 1);
  // A long lowercase name before the ID must not hide it.
  assert.equal(checkLine(`var macc_judge_recruiting_production_spreadsheet_id = '${fakeId}';`, 'x:1', src).length, 1);
  assert.equal(checkLine(`see docs.google.com/spreadsheets/d/x`, 'x:1', src).length, 1);
});

test('guard allows public Docs links and the NCFCA sign-up link', () => {
  assert.deepEqual(checkLine(`https://docs.google.com/document/d/${fakeId}/edit`, 'x:1', src), []);
  assert.deepEqual(checkLine('https://myplace.ncfca.org/set-judge-tournament/8a24785a-bcc8-46d5-bbc3-20280e5df119', 'x:1', src), []);
});

test('guard allows Google API hosts in the deploy script only', () => {
  const line = 'const API = "https://script.googleapis.com/v1/projects";';
  assert.deepEqual(checkLine(line, 'x:1', DEPLOY_SCRIPT), []);
  assert.equal(checkLine(line, 'x:1', src).length, 1);
  assert.equal(checkLine(line, 'x:1', path.join('scripts', 'other.mjs')).length, 1);
});
