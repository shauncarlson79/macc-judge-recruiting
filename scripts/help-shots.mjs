// Takes the pictures for the "How to use the hub" screen from the local preview (made-up people only) and writes
// them to src/client/help-shots.html. Run by hand after a change to a screen the help shows, then commit the file:
//   npm run dev            (in one terminal)
//   node scripts/help-shots.mjs [copies-folder]
// Needs Playwright with Chromium available on the machine (not a project dependency), like scripts/ui-check.mjs.
// Each picture is a phone-width (390 px), light-theme JPEG cropped around one button, with a red box around it.
// Pictures are stored as lowercase hex, so the no-AI guard's file-ID check (long mixed-case runs) never trips.
// Optional: a copies folder also gets each picture as a .jpg for review.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const base = process.env.PREVIEW_URL || 'http://localhost:8080/';
const copies = process.argv[2] || '';
const OUT = 'src/client/help-shots.html';
const WIDTH = 390;
const BUDGET = 600 * 1024; // all pictures together, before hex; keeps the help quick to open on a phone
if (copies) mkdirSync(copies, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: WIDTH, height: 844 }, deviceScaleFactor: 2, colorScheme: 'light' });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shots = {};

/**
 * Boxes `target` in red and saves a crop of the page around it. The crop starts at `from` (default: a little above
 * the target) and is `height` CSS px tall.
 */
async function shot(name, target, { from, height = 460 } = {}) {
  const el = page.locator(target).first();
  await el.scrollIntoViewIfNeeded();
  await el.evaluate((n) => { n.style.outline = '4px solid #d62828'; n.style.outlineOffset = '3px'; });
  const box = await page.evaluate(([t, f]) => {
    const r = document.querySelector(t).getBoundingClientRect();
    const top = f ? document.querySelector(f).getBoundingClientRect().top : r.top - 120;
    return { y: Math.max(0, Math.round(top + window.scrollY - 12)), page: document.documentElement.scrollHeight };
  }, [await el.evaluate((n) => { n.setAttribute('data-help-target', ''); return '[data-help-target]'; }), from || '']);
  const clip = { x: 0, y: box.y, width: WIDTH, height: Math.min(height, box.page - box.y) };
  const buf = await page.screenshot({ type: 'jpeg', quality: 50, fullPage: true, clip });
  await el.evaluate((n) => { n.style.outline = ''; n.style.outlineOffset = ''; n.removeAttribute('data-help-target'); });
  shots[name] = buf.toString('hex');
  if (copies) writeFileSync(join(copies, `${name}.jpg`), buf);
  process.stdout.write(`${name}: ${Math.round(buf.length / 1024)} KB\n`);
}

await page.goto(base);
await page.waitForTimeout(300);

// Sign in as the preview's family account and pick the first student (Sam Evans).
await page.click('#go-signin');
await page.fill('#email', 'parent@example.com');
await page.click('#form-email button[type=submit]');
await page.waitForSelector('#view-code:not([hidden])');
await page.fill('#code', '123456');
await shot('code', '#form-code button[type=submit]', { from: '#h-code', height: 400 });
await page.click('#form-code button[type=submit]');
await page.waitForSelector('#view-picker:not([hidden])');
await page.click('.person >> nth=1');
await page.waitForSelector('#hub:not([hidden])');

// Log an invite (so the hub has someone to follow up with), then the hub itself.
await shot('log', '#go-log', { from: '#h-list-wait', height: 420 });
await page.click('#go-log');
await page.fill('#log-first', 'Maria');
await page.fill('#log-last', 'Lopez');
await page.click('#form-log1 button[type=submit]');
await page.click('#log-rel label.chip:has-text("Church")');
await page.click('#log-type label.chip:has-text("Community")');
await page.click('#form-log2 button[type=submit]');
await page.click('#log-method label.chip:has-text("Phone call")');
await page.click('#form-log3 button[type=submit]');
await page.waitForSelector('#view-log4:not([hidden])');
await shot('logsave', '#form-log4 button[type=submit]', { from: '#h-log4', height: 520 });
await page.click('#form-log4 button[type=submit]');
await page.waitForSelector('#view-logdone:not([hidden])');
await page.click('#log-done');
await page.waitForSelector('#hub:not([hidden])');
await shot('hub', '.next-card', { from: '#h-welcome', height: 640 });

// Follow up with Maria.
await page.click('#list-wait .prow:has-text("Maria Lopez")');
await page.waitForSelector('#view-person:not([hidden])');
await shot('person', '#form-person h3', { height: 460 });
await page.click('#person-back');
await page.waitForSelector('#hub:not([hidden])');

// Scripts & emails.
await page.click('#go-guide');
await page.waitForSelector('#view-guide:not([hidden])');
await page.evaluate(() => { const d = document.querySelector('#guide-body details'); if (d) d.open = true; }); // the first script
await shot('guide', '#guide-body details[open] button:has-text("Copy text")', { height: 340 });
await page.click('#guide-back');
await page.waitForSelector('#hub:not([hidden])');

// Churches & organizations.
await page.click('#go-orgs');
await page.waitForSelector('#view-orgs:not([hidden])');
await page.waitForTimeout(300);
await shot('orgs', '#orgs-add', { from: '#h-orgs', height: 620 });
await page.click('#orgs-back');
await page.waitForSelector('#hub:not([hidden])');

// Club progress, last 7 days.
await page.click('#go-board');
await page.waitForSelector('#view-board:not([hidden])');
await page.click('#board-window label.chip:has-text("Last 7 days")');
await page.waitForTimeout(300);
await shot('board', '#board-window label.chip:has-text("Last 7 days")', { from: '#h-board', height: 560 });
await page.click('#board-back');
await page.waitForSelector('#hub:not([hidden])');

// A parent recruiting as Me: one card per student.
await page.click('#change-person');
await page.waitForSelector('#view-picker:not([hidden])');
await page.click('.person >> nth=0');
await page.waitForSelector('#family-wrap:not([hidden])');
await shot('family', '#family-wrap', { from: '#h-family-tiles', height: 560 });
await page.click('#sign-out');
await page.waitForSelector('#view-public:not([hidden])');

// Admin: Admin home, adding a registered judge, the roster form, and the big screen.
await page.click('#go-signin');
await page.fill('#email', 'admin@example.com');
await page.click('#form-email button[type=submit]');
await page.waitForSelector('#view-code:not([hidden])');
await page.fill('#code', '123456');
await page.click('#form-code button[type=submit]');
await page.waitForSelector('#view-admin:not([hidden])');
await shot('admin', '#admin-recruit-as', { from: '#h-admin', height: 560 });
await page.click('#judges-add');
await page.waitForSelector('#view-jedit:not([hidden])');
await shot('jedit', '#je-ref', { from: '#h-jedit', height: 720 });
await page.click('#jedit-back');
await page.waitForSelector('#view-judges:not([hidden])');
await page.click('#judges-back');
await page.waitForSelector('#view-admin:not([hidden])');
await page.click('#go-roster');
await page.waitForSelector('#view-roster:not([hidden])');
await page.click('#roster-add');
await page.waitForSelector('#view-rperson:not([hidden])');
await shot('roster', '#form-rperson button[type=submit]', { height: 380 });
await page.click('#rperson-back');
await page.waitForSelector('#view-roster:not([hidden])');
await page.click('#roster-back');
await page.waitForSelector('#view-admin:not([hidden])');
await page.click('#admin-board');
await page.waitForSelector('#view-board:not([hidden])');
await page.click('#go-big');
await page.waitForSelector('#view-big:not([hidden])');
await page.waitForTimeout(500);
await shot('bigprog', '#big-full', { from: '#h-big', height: 620 });
await page.click('#big-show label:has-text("Unassigned judges")');
await page.waitForSelector('#big-un:not([hidden])');
await page.waitForTimeout(300);
await shot('bigun', '#big-un-all', { from: '#h-big', height: 700 });

await browser.close();

const total = Object.values(shots).reduce((n, hex) => n + hex.length / 2, 0);
if (errors.length) { console.error(`Page errors: ${errors.join('; ')}`); process.exit(1); }
if (total > BUDGET) { console.error(`Pictures total ${Math.round(total / 1024)} KB, over the ${BUDGET / 1024} KB budget.`); process.exit(1); }
// One picture per line, keys in a fixed order, so a retake shows as a clean diff.
const lines = Object.keys(shots).sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(shots[k])}`);
writeFileSync(OUT, `{\n${lines.join(',\n')}\n}\n`);
process.stdout.write(`Wrote ${OUT}: ${Object.keys(shots).length} pictures, ${Math.round(total / 1024)} KB.\n`);
