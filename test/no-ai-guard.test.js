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

function scan() {
  const problems = [];
  for (const root of SCAN) {
    for (const file of filesUnder(path.join(ROOT, root))) {
      const rel = path.relative(ROOT, file);
      const text = fs.readFileSync(file, 'utf8');
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        const where = `${rel}:${i + 1}`;
        for (const m of line.matchAll(/\bhttps?:\/\/([a-z0-9.-]+)/gi)) {
          const host = m[1].toLowerCase();
          if (!ALLOWED_HOSTS.has(host)) problems.push(`${where} host not allowed: ${host}`);
        }
        for (const w of FORBIDDEN_WORDS) {
          if (new RegExp(`\\b${w.replace(/[-]/g, '\\-')}\\b`, 'i').test(line)) problems.push(`${where} AI service word: ${w}`);
        }
        for (const re of FORBIDDEN_APIS) {
          if (re.test(line) && !rel.startsWith('scripts' + path.sep)) problems.push(`${where} network call: ${re}`);
        }
        if (/docs\.google\.com\/spreadsheets\//i.test(line)) problems.push(`${where} spreadsheet link`);
        // Bare Google file IDs (about 44 characters). Public Docs/Slides links are allowed;
        // spreadsheet IDs belong in Script Properties only.
        const withoutDocLinks = line.replace(/docs\.google\.com\/(document|presentation)\/d\/[A-Za-z0-9_-]+/gi, '');
        if (/(^|[^A-Za-z0-9_-])[A-Za-z0-9_-]{40,50}([^A-Za-z0-9_-]|$)/.test(withoutDocLinks) &&
            /[0-9]/.test(withoutDocLinks) && /[A-Z]/.test(withoutDocLinks)) {
          const token = withoutDocLinks.match(/[A-Za-z0-9_-]{40,50}/)[0];
          if (/[0-9]/.test(token) && /[A-Z]/.test(token) && /[a-z]/.test(token)) problems.push(`${where} looks like a file ID`);
        }
      });
    }
  }
  return problems;
}

test('no AI services, network calls, or spreadsheet IDs in app code', () => {
  const problems = scan();
  assert.deepEqual(problems, [], `No-AI guard found problems:\n${problems.join('\n')}`);
});
