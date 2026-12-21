// Build check: syntax-checks every JS file and every inline <script> in the HTML pages, and validates the
// Apps Script manifest.
// No dependencies; run with `npm run check`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const roots = ['src', 'scripts', 'test'];
const files = [];
const pages = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (['.js', '.mjs'].includes(extname(p))) files.push(p);
    else if (extname(p) === '.html') pages.push(p);
  }
};
roots.forEach(walk);

let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) {
    failed++;
    console.error(`syntax error: ${f}\n${r.stderr}`);
  }
}

// Inline scripts (any attributes, except external src=) are compiled, never run. Scriptlets (<?= name ?>) are swapped for null first.
let inline = 0;
for (const f of pages) {
  const html = readFileSync(f, 'utf8');
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1])) continue; // external file, nothing inline to check
    inline++;
    try {
      new vm.Script(m[2].replace(/<\?=?[\s\S]*?\?>/g, 'null'), { filename: `${f} (inline script ${inline})` });
    } catch (e) {
      failed++;
      console.error(`syntax error: ${f} inline script\n${e.message}`);
    }
  }
}

const manifest = JSON.parse(readFileSync('src/appsscript.json', 'utf8'));
const expect = (cond, msg) => { if (!cond) { failed++; console.error(`manifest: ${msg}`); } };
expect(manifest.runtimeVersion === 'V8', 'runtimeVersion must be V8');
expect(manifest.timeZone === 'America/Chicago', 'timeZone must be America/Chicago');
expect(manifest.webapp?.executeAs === 'USER_DEPLOYING', 'webapp.executeAs must be USER_DEPLOYING');
expect(manifest.webapp?.access === 'ANYONE_ANONYMOUS', 'webapp.access must be ANYONE_ANONYMOUS');
const allowedScopes = new Set([
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/script.send_mail',
  // The club template's Judge Hub menu and setup screen (src/server/admin-setup.js): the menu and dialog in the sheet,
  // the daily refresh trigger it turns on, and the caller's email for its owner-only check.
  'https://www.googleapis.com/auth/script.container.ui',
  'https://www.googleapis.com/auth/script.scriptapp',
  'https://www.googleapis.com/auth/userinfo.email',
]);
// A missing list makes Apps Script infer broad scopes on its own, so it must be explicit.
expect(Array.isArray(manifest.oauthScopes) && manifest.oauthScopes.length > 0, 'oauthScopes must be an explicit, non-empty list');
for (const s of manifest.oauthScopes || []) expect(allowedScopes.has(s), `scope not approved: ${s}`);

if (failed) {
  console.error(`check failed: ${failed} problem(s)`);
  process.exit(1);
}
console.log(`check passed: ${files.length} JS files, ${inline} inline scripts, manifest OK`);
