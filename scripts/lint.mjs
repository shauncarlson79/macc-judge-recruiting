// Project lint rules (no dependencies). Run with `npm run lint`.
// Rules exist to protect personal data and keep the code reviewable.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (['.js', '.mjs', '.gs', '.html', '.json'].includes(extname(p))) files.push(p);
  }
};
['src', 'scripts', 'test'].forEach(walk);

const rules = [
  { id: 'no-logging', where: (f) => f.startsWith('src'), re: /\bconsole\.\w+\s*\(|\bLogger\.log\s*\(/,
    msg: 'Do not log from app code (logs could capture personal data).' },
  { id: 'no-eval', where: () => true, re: /\beval\s*\(|new\s+Function\s*\(/,
    msg: 'eval and new Function are not allowed.' },
  { id: 'safe-html', where: (f) => f.startsWith('src'), re: /\.(innerHTML|outerHTML)\s*\+?=|insertAdjacentHTML\s*\(/,
    allow: /safe-html:/, msg: 'Raw HTML insertion needs escaping and a "// safe-html: <reason>" comment on the same line.' },
  { id: 'unescaped-scriptlet', where: (f) => f.endsWith('.html'), re: /<\?!=/,
    msg: 'Use <?= ?> (escaped) scriptlets, not <?!= ?>.' },
  { id: 'no-tabs', where: () => true, re: /\t/, msg: 'Use spaces, not tabs.' },
  { id: 'no-trailing-space', where: () => true, re: /[ ]+$/, msg: 'Trailing whitespace.' },
];

let problems = 0;
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const r of rules) {
      if (!r.where(f) || !r.re.test(line)) continue;
      if (r.allow && r.allow.test(line)) continue;
      problems++;
      console.error(`${f}:${i + 1}  ${r.id}  ${r.msg}`);
    }
  });
}
if (problems) {
  console.error(`lint failed: ${problems} problem(s)`);
  process.exit(1);
}
console.log(`lint passed: ${files.length} files`);
