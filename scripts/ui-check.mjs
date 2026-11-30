// Walks the sign-in screens in the local preview and saves screenshots. Run by hand, not in CI:
//   npm run dev            (in one terminal)
//   node scripts/ui-check.mjs [output-folder]
// Needs Playwright with Chromium available on the machine (not a project dependency).
// Checks at phone (390 px) and desktop (1280 px), light and dark: no sideways scroll, 44 px tap targets,
// no console errors, wrong-code message, back button, and that a one-person account skips the picker.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.PREVIEW_URL || 'http://localhost:8080/';
const out = process.argv[2] || 'ui-check-output';
mkdirSync(out, { recursive: true });

const problems = [];
const check = (cond, msg) => { if (!cond) problems.push(msg); };

async function audit(page, label) {
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  const vw = page.viewportSize().width;
  check(sw <= vw, `${label}: page scrolls sideways (${sw} > ${vw})`);
  const small = await page.evaluate(() => [...document.querySelectorAll('button, a.btn, input')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => ({ t: (el.textContent || el.id).trim().slice(0, 30), h: el.getBoundingClientRect().height }))
    .filter((x) => x.h < 44));
  check(small.length === 0, `${label}: small tap targets ${JSON.stringify(small)}`);
}

const browser = await chromium.launch();
for (const [width, theme] of [[390, 'light'], [390, 'dark'], [1280, 'light'], [1280, 'dark']]) {
  const tag = `${width}-${theme}`;
  const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: theme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base);
  await page.waitForTimeout(300);
  await audit(page, `${tag} public`);
  await page.screenshot({ path: join(out, `${tag}-1-public.png`), fullPage: true });

  await page.click('#go-signin');
  await audit(page, `${tag} email`);
  await page.click('#form-email button[type=submit]');
  check(/full email/.test(await page.textContent('#msg-email')), `${tag}: no message for a blank email`);
  await page.fill('#email', 'parent@example.com');
  await page.screenshot({ path: join(out, `${tag}-2-email.png`), fullPage: true });
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.fill('#code', '000000');
  await page.click('#form-code button[type=submit]');
  await page.waitForFunction(() => /wrong/.test(document.getElementById('msg-code').textContent));
  await audit(page, `${tag} code`);
  await page.screenshot({ path: join(out, `${tag}-3-code-error.png`), fullPage: true });

  await page.goBack();
  await page.waitForSelector('#view-email:not([hidden])');
  check(true, 'back button returns to email');
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.fill('#code', '123 456');
  await page.click('#form-code button[type=submit]');
  await page.waitForSelector('#view-picker:not([hidden])');
  await audit(page, `${tag} picker`);
  await page.screenshot({ path: join(out, `${tag}-4-picker.png`), fullPage: true });
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Sam E\./.test(await page.textContent('#recruiting-as')), `${tag}: wrong person on welcome`);
  await page.screenshot({ path: join(out, `${tag}-5-welcome.png`), fullPage: true });

  await page.reload();
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Sam E\./.test(await page.textContent('#recruiting-as')), `${tag}: sign-in not remembered after reload`);
  await page.click('#sign-out');
  await page.waitForSelector('#view-public:not([hidden])');

  await page.click('#go-signin');
  await page.fill('#email', 'student@example.com');
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.fill('#code', '123456');
  await page.click('#form-code button[type=submit]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Robin S\./.test(await page.textContent('#recruiting-as')), `${tag}: one-person account did not skip the picker`);

  check(errors.length === 0, `${tag}: console errors ${JSON.stringify(errors)}`);
  await page.close();
}
await browser.close();

if (problems.length) {
  process.stderr.write(`UI check found ${problems.length} problem(s):\n${problems.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`UI check passed. Screenshots in ${out}/\n`);
