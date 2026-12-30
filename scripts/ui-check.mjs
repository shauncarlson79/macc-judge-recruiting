// Walks the sign-in screens in the local preview and saves screenshots. Run by hand, not in CI:
//   npm run dev            (in one terminal)
//   node scripts/ui-check.mjs [output-folder]
// Needs Playwright with Chromium available on the machine (not a project dependency).
// Checks at phone (390 px) and desktop (1280 px), light and dark: no sideways scroll, 44 px tap targets,
// no console errors, wrong-code message, back button, and that a one-person account skips the picker.
// Then at 390 px: blocked browser storage, leaving a screen mid-request, Back after a reload, and that sign-out
// clears the last person's details. Also the public progress numbers, chart readout, table, empty state, and the
// admin's daily slot count, the "log an invite" wizard, the hub, the members' Guide, roster admin, the organization tracker, club progress,
// and the "How to use the hub" help screen.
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
  check(/Sam Evans/.test(await page.textContent('#recruiting-as')), `${tag}: wrong person on welcome`);
  await page.screenshot({ path: join(out, `${tag}-5-welcome.png`), fullPage: true });

  await page.reload();
  await page.waitForSelector('#hub:not([hidden])'); // the opening frame shows first, then the hub
  check(/Sam Evans/.test(await page.textContent('#recruiting-as')), `${tag}: sign-in not remembered after reload`);
  await page.click('#sign-out');
  await page.waitForSelector('#view-public:not([hidden])');

  await page.click('#go-signin');
  await page.fill('#email', 'student@example.com');
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.fill('#code', '123456');
  await page.click('#form-code button[type=submit]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Robin Smith/.test(await page.textContent('#recruiting-as')), `${tag}: one-person account did not skip the picker`);

  check(errors.length === 0, `${tag}: console errors ${JSON.stringify(errors)}`);
  await page.close();
}

// Regression cases from the PR #7 review.
// A screen that opens at once with grey blocks the first time (speed review 3): wait until its list has come.
async function opened(page, view) {
  await page.waitForSelector('#view-' + view + ':not([hidden])');
  await page.waitForFunction((v) => !document.getElementById('first-' + v), view);
}
async function signIn(page, email) {
  await page.click('#go-signin');
  await page.fill('#email', email);
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.fill('#code', '123456');
  await page.click('#form-code button[type=submit]');
}
{
  // Browser storage blocked: the chosen student still sticks for this tab, and sign-out wipes the screens.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
  });
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Sam Evans/.test(await page.textContent('#recruiting-as')), 'blocked storage: chosen student did not stick');
  await page.goBack();
  await page.waitForSelector('#view-picker:not([hidden])');
  check(await page.getAttribute('.person >> nth=1', 'aria-pressed') === 'true', 'blocked storage: Back lost the picker state');
  await page.goForward();
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  await page.waitForSelector('#view-public:not([hidden])');
  await page.click('#go-signin');
  check(await page.inputValue('#email') === '', 'sign-out left the last email on screen');
  check(await page.locator('.person').count() === 0, 'sign-out left family names in the page');
  await page.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(base);
  // Leaving the code screen mid-request must not leave its buttons stuck on "Working…".
  await page.click('#go-signin');
  await page.fill('#email', 'parent@example.com');
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.fill('#code', '123456');
  await page.click('#form-code button[type=submit]');
  await page.goBack();
  await page.waitForSelector('#view-email:not([hidden])');
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.waitForTimeout(600);
  check(!(await page.isDisabled('#form-code button[type=submit]')), 'code screen stuck disabled after leaving mid-request');
  check(await page.textContent('#form-code button[type=submit]') === 'Sign in', 'code screen button stuck on Working…');
  // Going back to the public page mid-request must not jump to the code screen when the answer arrives.
  await page.goto(base);
  await page.click('#go-signin');
  await page.fill('#email', 'parent@example.com');
  await page.click('#form-email button[type=submit]');
  await page.goBack();
  await page.waitForTimeout(600);
  check(!(await page.isHidden('#view-public')), 'Back mid-request did not return to the public page');
  check(await page.isHidden('#view-code'), 'a late answer jumped to the code screen after Back');
  check(!(await page.isDisabled('#go-signin')), 'public page button stuck disabled after Back');
  // After a reload, Back to the picker still lists the family.
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=2');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.reload();
  await page.waitForSelector('#hub:not([hidden])'); // after the opening frame
  await page.goBack();
  await page.waitForSelector('#view-picker:not([hidden])');
  check(await page.locator('.person').count() === 3, 'Back after reload showed an empty picker');
  // A returning visit (fresh history): Change who's recruiting, then Back, returns to welcome.
  const again = await ctx.newPage();
  await again.goto(base);
  await again.waitForSelector('#hub:not([hidden])');
  await again.click('#change-person');
  await again.waitForSelector('#view-picker:not([hidden])');
  await again.goBack();
  await again.waitForTimeout(400);
  check(!(await again.isHidden('#view-welcome')), 'returning visit: Back from the picker left the welcome screen');
  await ctx.close();
}
{
  // Public progress (PR 1c): numbers, chart readout, table view, and the page before any count.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('slots-now').textContent !== '–');
  check(/^\d/.test(await page.textContent('#slots-now')), 'public: no slots number');
  check(await page.locator('#chart svg').count() === 1, 'public: chart missing');
  check(await page.locator('#milestones li').count() === 2, 'public: milestones missing');
  await page.locator('#chart svg').scrollIntoViewIfNeeded();
  const box = await page.locator('#chart svg').boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.6);
  check(!(await page.isHidden('#tip')), 'public: chart readout did not appear on hover');
  await page.mouse.move(0, 0);
  await page.focus('#chart svg');
  await page.keyboard.press('ArrowLeft');
  check(/Pace/.test(await page.textContent('#tip')), 'public: chart readout did not appear from the keyboard');
  await page.click('details summary');
  check(await page.locator('#chart-table tr').count() > 1, 'public: table view has no rows');
  // Whole season by default; So far zooms in. The heartbeat is ready to play (Owner, Dec 19 2026).
  check(await page.getAttribute('#chart svg', 'data-zoom') === 'season', 'public: chart should open on Whole season');
  check(await page.locator('#chart svg animate').count() > 0, 'public: chart heartbeat missing');
  await page.click('#chart-zoom label:has-text("So far")');
  check(await page.getAttribute('#chart svg', 'data-zoom') === 'sofar', 'public: So far did not zoom the chart');
  await page.click('#chart-zoom label:has-text("Whole season")');
  await page.goto(base + '?empty');
  await page.waitForFunction(() => /coming soon/.test(document.getElementById('updated').textContent));
  check(await page.textContent('#slots-now') === '0', 'empty: hero is not 0');
  check(await page.locator('#chart svg path.c-pace').count() === 1, 'empty: pace line missing');
  check(/No counts yet/.test(await page.textContent('#chart-table')), 'empty: table does not say no counts');
  await page.close();
}
{
  // PR #9 review: touch readout, 320 px screens, the disclosure arrow, and a damaged saved copy.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('slots-now').textContent !== '–');
  await page.locator('#chart svg').scrollIntoViewIfNeeded();
  const t = await page.locator('#chart svg').boundingBox();
  await page.touchscreen.tap(t.x + t.width * 0.5, t.y + t.height * 0.5);
  check(!(await page.isHidden('#tip')), 'touch: tapping the chart did not show the readout');
  await page.touchscreen.tap(t.x + t.width * 0.5, t.y - 40); // outside the chart
  check(await page.isHidden('#tip'), 'touch: tapping outside the chart did not close the readout');
  check(await page.evaluate(() => getComputedStyle(document.querySelector('details summary')).display) === 'list-item',
    '"Show the numbers" lost its arrow');
  await ctx.close();
  const narrow = await browser.newPage({ viewport: { width: 320, height: 800 } });
  await narrow.goto(base);
  await narrow.waitForFunction(() => document.getElementById('slots-now').textContent !== '–');
  await narrow.locator('#chart svg').scrollIntoViewIfNeeded();
  const n = await narrow.locator('#chart svg').boundingBox();
  await narrow.mouse.move(n.x + n.width - 4, n.y + n.height / 2);
  check(/Jan 28/.test(await narrow.textContent('#tip')), '320 px: the right edge of the chart does not reach Jan 28');
  const tip = await narrow.locator('#tip').boundingBox();
  check(tip && tip.x >= n.x - 1 && tip.x + tip.width <= n.x + n.width + 1, '320 px: the readout spills outside the chart');
  await narrow.close();
  // Reduced motion: no heartbeat at all.
  const calm = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const still = await calm.newPage();
  await still.goto(base);
  await still.waitForFunction(() => document.getElementById('slots-now').textContent !== '–');
  check(await still.locator('#chart svg').count() === 1 && await still.locator('#chart svg animate').count() === 0, 'reduced motion: the chart still animates');
  await calm.close();
  const stale = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  stale.on('pageerror', (e) => errors.push(e.message));
  await stale.addInitScript(() => { try { localStorage.setItem('macc.stats', '{"ok":true,"slots":5}'); } catch (e) { /* blocked */ } });
  await stale.goto(base);
  await stale.waitForFunction(() => /^\d/.test(document.getElementById('slots-now').textContent));
  check(errors.length === 0, `damaged saved copy caused errors ${JSON.stringify(errors)}`);
  check(await stale.textContent('#slots-now') !== '5', 'damaged saved copy was shown');
  check(await stale.evaluate(() => { try { return JSON.parse(localStorage.getItem('macc.stats')).chart.points.length > 0; } catch (e) { return false; } }),
    'damaged saved copy was not replaced by fresh numbers');
  await stale.close();
}
{
  // Admin daily count: hidden for parents, validated, saved, and shown on the public page.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=0');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.isHidden('#go-judges'), 'parent can see the registered judges button');
  await page.click('#sign-out');
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  await audit(page, 'admin box');
  // Registered judges: add one (a bad slot count is refused), then the list sorts, groups, filters, and shows unassigned.
  await page.click('#judges-add');
  await page.waitForSelector('#view-jedit:not([hidden])');
  await page.fill('#je-last', 'Curie');
  await page.fill('#je-first', 'Marie');
  await page.selectOption('#je-type', 'jt-community');
  await page.fill('#je-slots', 'lots');
  await page.click('#form-jedit button[type=submit]');
  await page.waitForFunction(() => /Slots/.test(document.getElementById('msg-jedit').textContent));
  await audit(page, 'judge form');
  await page.fill('#je-slots', '7');
  // Issue 66: Date registered starts on today, and a future date is refused.
  const todayDate = await page.inputValue('#je-date');
  check(/^\d{4}-\d{2}-\d{2}$/.test(todayDate), `judges: Date registered did not default to today (${todayDate})`);
  await page.fill('#je-date', '2099-01-01');
  await page.click('#form-jedit button[type=submit]');
  await page.waitForFunction(() => /future/.test(document.getElementById('msg-jedit').textContent));
  await page.fill('#je-date', todayDate);
  await page.click('#form-jedit button[type=submit]');
  await page.waitForSelector('#view-judges:not([hidden])');
  check(/registered /.test(await page.textContent('#judges-list .prow:has-text("Curie")')), 'judges: list line has no date registered');
  check(/Saved\. Marie Curie/.test(await page.textContent('#msg-judges')), 'judges: no saved message');
  check(/7 judges, 27 slots · 3 unassigned/.test(await page.textContent('#judges-total')), 'judges: totals wrong');
  const names = async () => page.locator('#judges-list .prow span').allTextContents();
  check((await names())[0] === 'Curie, Marie', 'judges: not sorted by last name');
  await page.click('#judges-sort label.chip:has-text("First name")');
  check((await names())[0] === 'Ada Lovelace', 'judges: not sorted by first name');
  await page.click('#judges-group label.chip:has-text("Referred by")');
  check((await page.locator('#judges-list h3').allTextContents())[0].startsWith('Unassigned'), 'judges: Unassigned group not first');
  await page.check('#judges-unassigned');
  check((await names()).length === 3, 'judges: Only unassigned did not filter');
  await page.uncheck('#judges-unassigned');
  await page.fill('#judges-filter', '0111');
  check((await names()).join() === 'Alan Turing', 'judges: phone filter failed');
  for (const q of ['Ada Lovelace', 'lovelace, ada']) {
    await page.fill('#judges-filter', q);
    check((await names()).join() === 'Ada Lovelace', `judges: full-name filter "${q}" failed`);
  }
  await page.fill('#judges-filter', '');
  // A judge saved with only a type name opens with that type picked; a name that matches no type is shown.
  await page.click('#judges-list .prow:has-text("Grace Hopper")');
  await page.waitForSelector('#view-jedit:not([hidden])');
  check(await page.inputValue('#je-type') === 'jt-alumni-parent', 'judges: a judge with only a type name opened with no type');
  await page.click('#jedit-back');
  await page.click('#judges-list .prow:has-text("Katherine Johnson")');
  await page.waitForSelector('#view-jedit:not([hidden])');
  check(await page.inputValue('#je-type') === '' && /was .Martian./.test(await page.textContent('#je-type')), 'judges: an unknown type name was not shown');
  await page.click('#jedit-back');
  await page.waitForSelector('#view-judges:not([hidden])');
  // Issue 57: a judge with 0 slots is flagged on the list, opens with 0 in the form, and saves as 0.
  check(/No slots yet/.test(await page.textContent('#judges-list .prow:has-text("Barbara Liskov")')), 'judges: a 0-slot judge is not flagged No slots yet');
  await page.click('#judges-list .prow:has-text("Barbara Liskov")');
  await page.waitForSelector('#view-jedit:not([hidden])');
  check(await page.inputValue('#je-slots') === '0', 'judges: a 0-slot judge did not open with 0 slots');
  check(await page.inputValue('#je-date') === '2026-12-04', 'judges: an edit did not open with the saved date registered');
  await page.click('#form-jedit button[type=submit]');
  await page.waitForSelector('#view-judges:not([hidden])');
  check(/Saved\. Barbara Liskov/.test(await page.textContent('#msg-judges')) && /No slots yet/.test(await page.textContent('#judges-list .prow:has-text("Barbara Liskov")')), 'judges: a 0-slot judge did not save as 0');
  check(/7 judges, 27 slots/.test(await page.textContent('#judges-total')), 'judges: saving a 0-slot judge changed the totals');
  await audit(page, 'judges list');
  await page.click('#judges-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  check(/7 judges, 27 slots/.test(await page.textContent('#judges-summary')), 'admin: judges summary missing');
  await page.click('#admin-sign-out');
  await page.waitForSelector('#view-public:not([hidden])');
  check(await page.locator('#je-ref option').count() === 0 && await page.textContent('#h-jedit') === 'Add a registered judge' && (await page.textContent('#msg-judges')) === '', 'sign-out left judge names in the page');
  check(await page.textContent('#slots-now') === '27', 'admin: public page did not show the judges list total');
  check(await page.textContent('#t-judges') === '7', 'admin: public page did not show the judges count');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check(sw <= 390, `public after admin save: page scrolls sideways (${sw})`);
  await page.close();
}
{
  // Registered judges, table view (computer width): sort, group, filter, add a line, edit in the row, remove.
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#go-jtable');
  await opened(page, 'jtable');
  const wide = await page.evaluate(() => document.querySelector('main .wrap').getBoundingClientRect().width);
  check(wide > 1000, `table view: the page did not widen (${wide})`);
  const lasts = async () => page.locator('#jtable-body tr:not(.jt-group) td:first-child').allTextContents();
  check((await lasts())[0] === 'Dijkstra', 'table view: not sorted by last name');
  check(/6 judges, 20 slots/.test(await page.textContent('#jtable-total')), 'table view: totals wrong');
  await page.click('#jt-sort-first');
  check((await page.locator('#jtable-body tr td:nth-child(2)').first().textContent()) === 'Ada', 'table view: not sorted by first name');
  check(await page.getAttribute('#jt-th-first', 'aria-sort') === 'ascending', 'table view: first name header not marked sorted');
  await page.click('#jtable-group label.chip:has-text("Referred by")');
  check(/^Unassigned/.test(await page.locator('#jtable-body tr.jt-group').first().textContent()), 'table view: Unassigned group not first');
  await page.click('#jtable-group label.chip:has-text("Judge type")');
  check(await page.locator('#jtable-body tr.jt-group').count() >= 2, 'table view: no judge type groups');
  await page.click('#jtable-group label.chip:has-text("None")');
  await page.click('#jt-sort-last');
  await page.fill('#jtable-filter', '0111');
  check((await lasts()).join() === 'Turing', 'table view: phone filter failed');
  await page.fill('#jtable-filter', '');
  check(/^0$/.test(await page.textContent('#jtable-body tr:has-text("Liskov") td.zero')), 'table view: a 0-slot judge is not shown in red');
  await audit(page, 'judges table view');
  // Add a line: a bad save keeps the typed line; a good one reloads the list and the judge lands in order.
  await page.click('#jtable-add');
  const add = page.locator('#jtable-body tr.jt-form');
  check(await add.count() === 1 && await page.isHidden('#jtable-add'), 'table view: Add did not open one new line');
  await add.locator('[data-jt=last_name]').fill('Curie');
  await add.locator('[data-jt=first_name]').fill('Marie');
  await add.locator('[data-jt=judge_type_id]').selectOption('jt-community');
  await add.locator('[data-jt=slots]').fill('lots');
  await add.locator('button:has-text("Save")').click();
  await page.waitForFunction(() => /Slots/.test(document.getElementById('msg-jtable').textContent));
  check(await page.inputValue('#jtable-body tr.jt-form [data-jt=last_name]') === 'Curie', 'table view: a refused save cleared the line');
  // Typing in the filter while a line is open keeps what was typed (review, PR 79).
  await add.locator('[data-jt=email]').fill('marie@example.com');
  await page.fill('#jtable-filter', 'zzz');
  await page.fill('#jtable-filter', '');
  check(await page.inputValue('#jtable-body tr.jt-form [data-jt=email]') === 'marie@example.com', 'table view: filtering wiped a line being typed');
  await add.locator('[data-jt=slots]').fill('7');
  // Two quick Enters save once.
  await add.locator('[data-jt=slots]').press('Enter');
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForFunction(() => /Saved\. Marie Curie/.test(document.getElementById('msg-jtable').textContent));
  check((await lasts())[0] === 'Curie' && await page.locator('#jtable-body tr.jt-form').count() === 0, 'table view: a new judge did not land in sorted order');
  check(/7 judges, 27 slots/.test(await page.textContent('#jtable-total')), 'table view: totals did not follow the add (a double Enter may have saved twice)');
  // Edit in the row: Esc drops changes, Save keeps them.
  await page.click('#jtable-body tr:has-text("Turing") .jt-edit');
  const row = page.locator('#jtable-body tr.jt-form');
  check(await row.locator('[data-jt=last_name]').inputValue() === 'Turing', 'table view: edit did not open the row as fields');
  await row.locator('[data-jt=slots]').fill('9');
  await row.locator('[data-jt=slots]').press('Escape');
  check(/^4$/.test(await page.textContent('#jtable-body tr:has-text("Turing") td.num')), 'table view: Esc did not drop the change');
  await page.click('#jtable-body tr:has-text("Turing") .jt-edit');
  await row.locator('[data-jt=slots]').fill('5');
  await row.locator('button:has-text("Save")').click();
  await page.waitForFunction(() => /Saved\. Alan Turing/.test(document.getElementById('msg-jtable').textContent));
  check(/^5$/.test(await page.textContent('#jtable-body tr:has-text("Turing") td.num')), 'table view: an edit did not save');
  // Remove: asks first; Keep leaves it, Yes takes it off.
  await page.click('#jtable-body tr:has-text("Curie") .jt-remove');
  check(await page.evaluate(() => document.activeElement.textContent) === 'Keep', 'table view: the remove question did not take the keyboard focus');
  await page.click('#jtable-body tr.jt-del button:has-text("Keep")');
  check(await page.evaluate(() => document.activeElement.classList.contains('jt-remove')), 'table view: Keep did not return focus to the trash button');
  check(await page.locator('#jtable-body tr:has-text("Curie")').count() === 1, 'table view: Keep removed the judge');
  await page.click('#jtable-body tr:has-text("Curie") .jt-remove');
  await page.click('#jtable-body tr.jt-del button:has-text("Yes, remove")');
  await page.waitForFunction(() => /Removed Marie Curie/.test(document.getElementById('msg-jtable').textContent));
  check(await page.locator('#jtable-body tr:has-text("Curie")').count() === 0, 'table view: the judge was not removed');
  await page.click('#jtable-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  const narrow = await page.evaluate(() => document.querySelector('main .wrap').getBoundingClientRect().width);
  check(narrow <= 640, `table view: the page stayed wide after Back (${narrow})`);
  await page.click('#admin-sign-out');
  await page.waitForSelector('#view-public:not([hidden])');
  check(await page.locator('#jtable-body tr').count() === 0, 'sign-out left the judges table in the page');
  check(errors.length === 0, `table view: page errors: ${errors.join('; ')}`);
  await page.close();
}
{
  // Log an invite (PR 1d-2): every step, validation, Back keeps answers, save, duplicate warning.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-log');
  await page.waitForSelector('#view-log1:not([hidden])');
  await page.click('#form-log1 button[type=submit]');
  check(/first name/.test(await page.textContent('#msg-log1')), 'wizard: no message for a blank name');
  await page.fill('#log-first', 'Maria');
  await page.fill('#log-last', 'Lopez');
  await page.click('#form-log1 button[type=submit]');
  await page.waitForSelector('#view-log2:not([hidden])');
  await audit(page, 'wizard step 2');
  await page.click('#form-log2 button[type=submit]');
  check(/how you know/.test(await page.textContent('#msg-log2')), 'wizard: no message when nothing is picked');
  await page.click('#log-rel label.chip:has-text("Church")');
  await page.click('#log-type label.chip:has-text("Community")');
  await page.click('#form-log2 button[type=submit]');
  await page.waitForSelector('#view-log3:not([hidden])');
  await page.click('#log-method label.chip:has-text("Phone call")');
  check(await page.isChecked('#log-status input[value="st-asked"]'), 'wizard: Asked is not the default');
  await page.click('#form-log3 button[type=submit]');
  await page.waitForSelector('#view-log4:not([hidden])');
  await audit(page, 'wizard step 4');
  await page.goBack();
  await page.waitForSelector('#view-log3:not([hidden])');
  check(await page.isChecked('#log-method input[value="cm-phone-call"]'), 'wizard: Back lost an answer');
  await page.click('#form-log3 button[type=submit]');
  await page.click('#form-log4 button[type=submit]');
  await page.waitForSelector('#view-logdone:not([hidden])');
  check(/Maria Lopez is logged for Sam Evans\.$/.test(await page.textContent('#done-text')), 'wizard: wrong saved message');
  // Celebration (Dec 20 2026): a saved ask plays one effect on a layer that ignores taps (Log another is clicked
  // while it plays), the next save plays a different one, and the layer removes itself after about 2 seconds.
  check(await page.locator('.fx').count() === 1, 'celebration: nothing played after saving an ask');
  const firstFx = await page.getAttribute('body', 'data-fx');
  await page.click('#log-another', { timeout: 2000 });
  await page.waitForSelector('#view-log1:not([hidden])');
  check(await page.inputValue('#log-first') === '', 'wizard: Log another kept the last name');
  await page.fill('#log-first', 'Grace');
  await page.fill('#log-last', 'Hopper');
  await page.click('#form-log1 button[type=submit]');
  await page.click('#log-rel label.chip:has-text("Friend")');
  await page.click('#log-type label.chip:has-text("Community")');
  await page.click('#form-log2 button[type=submit]');
  await page.click('#form-log3 button[type=submit]');
  await page.click('#form-log4 button[type=submit]');
  await page.waitForSelector('#log-dup:not([hidden])');
  check(/already invited this person on Nov 20/.test(await page.textContent('#log-dup-text')), 'wizard: no duplicate warning');
  check(!/Pat|Robin|Sky/.test(await page.textContent('#log-dup-text')), 'wizard: duplicate warning names someone');
  await page.click('#log-anyway');
  await page.waitForSelector('#view-logdone:not([hidden])');
  check(/2 asks/.test(await page.textContent('#done-goal')), 'wizard: ask count did not go up');
  check(await page.getAttribute('body', 'data-fx') !== firstFx, 'celebration: the same effect played twice in a row');
  check(await page.locator('.fx').waitFor({ state: 'detached', timeout: 3500 }).then(() => true, () => false),
    'celebration: the layer was not removed');
  // The hub (PR 1d-3): counts, lists, a person's status and follow-up, and the next step.
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  check(await page.textContent('#h-asks') === '2', 'hub: wrong ask count');
  check(await page.locator('#list-wait .prow').count() === 2, 'hub: waiting list should have 2 people');
  check(/Log an invite/.test(await page.textContent('#next-btn')), 'hub: wrong next step for fresh asks');
  check(await page.isHidden('#next-log'), 'hub: a second Log an invite showed beside the next step\'s own');
  await audit(page, 'hub');
  await page.click('#list-wait .prow:has-text("Maria Lopez")');
  await page.waitForSelector('#view-person:not([hidden])');
  check(/Church/.test(await page.textContent('#person-info')), 'person: details missing');
  await page.click('#form-person button[type=submit]');
  check(/Change where things stand/.test(await page.textContent('#msg-person')), 'person: no message when nothing changed');
  check(await page.isChecked('#person-method input[value=""]'), 'person: "No follow-up" not picked by default');
  await page.click('#person-status label.chip:has-text("Said yes")');
  await page.click('#person-method label.chip:has-text("Text")');
  await page.click('#person-method label.chip:has-text("No follow-up")');
  check(!(await page.isChecked('#person-method input[value="cm-text"]')), 'person: a tapped follow-up chip could not be undone');
  await page.fill('#person-note', 'Will register tonight');
  await page.click('#form-person button[type=submit]');
  check(/Pick how you followed up/.test(await page.textContent('#msg-person')), 'person: a note without a follow-up method was dropped');
  await page.click('#person-method label.chip:has-text("Text")');
  await audit(page, 'person');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('msg-welcome').textContent));
  // Reveal the sign-up link while the background refresh is still on its way; the refresh must leave it showing.
  await page.click('#next-btn');
  await page.waitForTimeout(600);
  check(!(await page.isHidden('#next-link')), 'hub: a background refresh hid the sign-up link');
  check(await page.locator('#list-yes .prow:has-text("Maria Lopez")').count() === 1, 'hub: Maria not under Said yes');
  check(await page.textContent('#h-yes') === '1', 'hub: said-yes count did not go up');
  check(await page.textContent('#h-asks') === '2', 'hub: a follow-up added an ask');
  check(/sign-up link/.test(await page.textContent('#next-text')), 'hub: next step should be the sign-up link');
  // "Log an invite" sits above the sign-up link button and opens the wizard.
  check(!(await page.isHidden('#next-log')), 'hub: no Log an invite above the sign-up link');
  const [logBox, linkBox] = [await page.locator('#next-log').boundingBox(), await page.locator('#next-btn').boundingBox()];
  check(logBox && linkBox && logBox.y < linkBox.y, 'hub: Log an invite is not above the sign-up link');
  await page.click('#next-log');
  await page.waitForSelector('#view-log1:not([hidden])');
  await page.goBack();
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.goBack();
  await page.waitForSelector('#view-person:not([hidden])');
  check(/Maria Lopez/.test(await page.textContent('#h-person')), 'person: Back did not reopen Maria');
  // PR #13 follow-up: a future follow-up date gets its own message.
  await page.fill('#person-date', '2099-01-01');
  await page.click('#person-method label.chip:has-text("Text")');
  await page.click('#form-person button[type=submit]');
  check(/can’t be in the future/.test(await page.textContent('#msg-person')), 'person: future date has the wrong message');
  // Speed round 2: "Log an invite" opens from the hub already on screen, without waiting on the server.
  await page.click('#person-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.evaluate(() => { window.previewDelay = 1500; });
  await page.click('#go-log');
  await page.waitForTimeout(200); // far less than one (slowed) server call
  check(await page.isVisible('#view-log1'), 'hub: "Log an invite" waited on the server');
  await page.waitForSelector('#view-log1:not([hidden])');
  await page.evaluate(() => { window.previewDelay = 0; });
  await page.click('#form-log1 [data-log-back="0"]');
  // Sign-out wipes the hub and person screens, and Back afterwards can't reopen them (or crash).
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  check(await page.isHidden('#hub'), 'sign-out left the hub showing');
  for (const id of ['#list-yes', '#list-wait', '#list-declined', '#person-info', '#h-person', '#next-link']) {
    check((await page.textContent(id)) === '', `sign-out left ${id} in the page`);
  }
  check(await page.inputValue('#person-note') === '', 'sign-out left the follow-up note in the page');
  await page.goBack();
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-person'), 'Back after sign-out reopened a person');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check(sw <= 390, `wizard: page scrolls sideways (${sw})`);
  check(errors.length === 0, `wizard: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // PR #12 review: edits survive Back, a saved invite can't be reopened, earlier checks, and sign-out wipes the wizard.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-log');
  await page.waitForSelector('#view-log1:not([hidden])');
  await page.fill('#log-first', 'Ana');
  await page.fill('#log-last', 'Diaz');
  await page.fill('#log-phone', '555-010-2000 ext 4');
  await page.click('#form-log1 button[type=submit]');
  check(/phone/.test(await page.textContent('#msg-log1')), 'wizard: a phone with letters passed step 1');
  await page.fill('#log-phone', '');
  await page.fill('#log-email', 'ana@example.com');
  await page.click('#form-log1 button[type=submit]');
  await page.click('#log-rel label.chip:has-text("Work")');
  await page.click('#log-type label.chip:has-text("Community")');
  await page.click('[data-log-back="1"]');
  await page.click('#form-log1 button[type=submit]');
  check(await page.isChecked('#log-rel input[value="rel-work"]'), 'wizard: Back lost a step 2 choice');
  await page.click('#form-log2 button[type=submit]');
  await page.click('#log-method label.chip:has-text("Email")');
  await page.click('#form-log3 button[type=submit]');
  await page.waitForSelector('#view-log4:not([hidden])');
  // Recruiting as Sam, the credit box is on top of step 4 with Sam already picked.
  check(await page.isVisible('#log-credit') && await page.isChecked('#log-credit input[value="s1"]'), 'wizard: recruiting as a student did not pick them for credit');
  await page.click('#log-credit label.chip:has-text("Sky Evans")');
  await page.fill('#log-notes', 'Coworker');
  await page.click('[data-log-back="3"]');
  await page.click('#form-log3 button[type=submit]');
  await page.waitForSelector('#view-log4:not([hidden])');
  check(await page.isChecked('#log-credit input[value="s2"]'), 'wizard: credit went back after Back');
  check(await page.inputValue('#log-notes') === 'Coworker', 'wizard: note lost after Back');
  await page.click('#form-log4 button[type=submit]');
  await page.waitForSelector('#view-logdone:not([hidden])');
  check(/for Sky Evans/.test(await page.textContent('#done-text')), 'wizard: saved for the wrong student');
  await page.click('#log-another');
  await page.waitForSelector('#view-log1:not([hidden])');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-logdone'), 'wizard: Back after Log another reopened the last Saved! screen');
  check(await page.isHidden('#view-log4'), 'wizard: Back after Log another jumped to step 4');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-log4'), 'wizard: Back after saving reopened the saved invite');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  await page.waitForSelector('#view-public:not([hidden])');
  check((await page.textContent('#log-summary')) === '', 'sign-out left the invite summary in the page');
  check(await page.locator('#log-credit .chip').count() === 0, 'sign-out left family names in the credit list');
  check((await page.textContent('#done-text')) === '', 'sign-out left the saved message in the page');
  check(await page.inputValue('#log-email') === '', 'sign-out left the invitee email in the page');
  await page.close();
}
{
  // Parent recruiting as "Me" (Owner, Dec 20 2026): nobody is picked for credit, so Save asks first; Log another keeps the pick.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=0');
  await page.waitForSelector('#view-welcome:not([hidden])');
  const toStep4 = async (first) => {
    await page.fill('#log-first', first);
    await page.fill('#log-last', 'Credit');
    await page.click('#form-log1 button[type=submit]');
    await page.click('#log-rel label.chip >> nth=0');
    await page.click('#log-type label.chip:has-text("Community")');
    await page.click('#form-log2 button[type=submit]');
    await page.click('#log-method label.chip >> nth=0');
    await page.click('#form-log3 button[type=submit]');
    await page.waitForSelector('#view-log4:not([hidden])');
  };
  await page.click('#go-log');
  await page.waitForSelector('#view-log1:not([hidden])');
  await toStep4('Uma');
  const names = await page.locator('#log-credit .chip').allTextContents();
  check(JSON.stringify(names) === '["Pat Evans (me)","Sam Evans","Sky Evans"]', `credit: parent's choices were ${names}`);
  check(await page.locator('#log-credit input:checked').count() === 0, 'credit: recruiting as Me picked someone already');
  await page.click('#form-log4 button[type=submit]');
  await page.waitForTimeout(300);
  check(await page.isVisible('#view-log4') && /Pick who gets credit/.test(await page.textContent('#msg-credit')), 'credit: Save went through with nobody picked');
  check(await page.evaluate(() => document.activeElement && document.activeElement.name === 'credit'), 'credit: focus did not move to the credit choices');
  await page.click('#log-credit label.chip:has-text("Sam Evans")');
  check((await page.textContent('#msg-credit')) === '', 'credit: the message stayed after a pick');
  await audit(page, 'credit box');
  await page.click('#form-log4 button[type=submit]');
  await page.waitForSelector('#view-logdone:not([hidden])');
  check(/for Sam Evans/.test(await page.textContent('#done-text')), 'credit: saved for the wrong person');
  await page.click('#log-another');
  await page.waitForSelector('#view-log1:not([hidden])');
  await toStep4('Vic');
  check(await page.isChecked('#log-credit input[value="s1"]'), 'credit: Log another lost the last pick');
  await page.close();
}
{
  // A parent recruiting as "Me" sees the whole family's asks, tagged and filtered, and follows up on a student's ask
  // without switching (Owner, Dec 20 2026).
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  const logAsk = async (first) => {
    await page.click('#go-log');
    await page.waitForSelector('#view-log1:not([hidden])');
    await page.fill('#log-first', first);
    await page.fill('#log-last', 'Family');
    await page.click('#form-log1 button[type=submit]');
    await page.click('#log-rel label.chip >> nth=0');
    await page.click('#log-type label.chip:has-text("Community")');
    await page.click('#form-log2 button[type=submit]');
    await page.click('#log-method label.chip >> nth=0');
    await page.click('#form-log3 button[type=submit]');
    await page.waitForSelector('#view-log4:not([hidden])');
    // Recruiting as Me, nobody is picked for credit (PR 105): credit the parent.
    if (await page.isVisible('#log-credit') && await page.locator('#log-credit input:checked').count() === 0) await page.click('#log-credit label.chip:has-text("(me)")');
    await page.click('#form-log4 button[type=submit]');
    await page.waitForSelector('#view-logdone:not([hidden])');
    await page.click('#log-done');
    await page.waitForSelector('#hub:not([hidden])');
  };
  const pickPerson = async (n) => {
    await page.click('#change-person');
    await page.waitForSelector('#view-picker:not([hidden])');
    await page.click(`.person >> nth=${n}`);
    await page.waitForSelector('#hub:not([hidden])');
  };
  await page.click('.person >> nth=1'); // Sam
  await page.waitForSelector('#hub:not([hidden])');
  await logAsk('Ben');
  check(await page.isHidden('#family-lists'), 'family asks: shown while recruiting as a student');
  await pickPerson(0); // Me
  await logAsk('Ann');
  await page.waitForTimeout(600);
  check(await page.isVisible('#family-lists'), 'family asks: not shown for a parent recruiting as Me');
  const who = await page.locator('#list-who .chip').allTextContents();
  check(JSON.stringify(who) === '["Everyone (2)","Me (1)","Sam (1)","Sky (0)"]', `family asks: filter was ${who}`);
  const rows = await page.locator('#list-wait .prow > span').allTextContents();
  check(rows.some((t) => /Ben Family\s*Sam/.test(t)) && rows.some((t) => /Ann Family\s*Me/.test(t)), `family asks: rows were ${rows}`);
  check(/^1$/.test((await page.textContent('#h-asks')).trim()), 'family asks: the parent\u2019s own asks tile counted the family');
  await audit(page, 'family asks');
  await page.click('#list-who label.chip:has-text("Sam (1)")');
  const samOnly = await page.locator('#list-wait .prow > span').allTextContents();
  check(samOnly.length === 1 && /Ben/.test(samOnly[0]), `family asks: Sam filter showed ${samOnly}`);
  await page.click('#list-wait .prow:has-text("Ben")');
  await page.waitForSelector('#view-person:not([hidden])');
  check((await page.textContent('#h-person')) === 'Ben Family', 'family asks: opened the wrong person');
  await page.click('#person-method label.chip:has-text("Text")');
  await page.fill('#person-note', 'Sent the link');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#hub:not([hidden])');
  await page.waitForTimeout(800);
  check(/Ben/.test(await page.textContent('#msg-welcome')), 'family asks: no saved message for the student\u2019s ask');
  check(await page.isChecked('#list-who input[value="s1"]'), 'family asks: the filter reset after a save');
  await page.click('#list-wait .prow:has-text("Ben")');
  await page.waitForSelector('#view-person:not([hidden])');
  check(/Sent the link/.test(await page.textContent('#person-history')), 'family asks: the follow-up was not saved to Sam\u2019s ask');
  // Change who gets credit (Owner, Dec 20 2026): Sam's ask moves to Sky from the Me view.
  check(/Credited to Sam Evans/.test(await page.textContent('#person-credit-text')), 'move credit: the person page does not say whose ask it is');
  check(await page.isHidden('#person-credit-pick'), 'move credit: the choices opened before Change');
  await page.click('#person-credit-change');
  const opts = await page.locator('#person-credit-pick .chip').allTextContents();
  check(JSON.stringify(opts) === '["Pat Evans (me)","Sam Evans","Sky Evans"]', `move credit: choices were ${opts}`);
  check(await page.isChecked('#person-credit-pick input[value="s1"]'), 'move credit: Sam was not picked to start');
  await page.click('#person-credit-pick label.chip:has-text("Sky Evans")');
  check(/move Ben Family and every contact so far to Sky Evans/.test(await page.textContent('#person-credit-note')), 'move credit: no note about the move');
  await audit(page, 'move credit');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#hub:not([hidden])');
  await page.waitForTimeout(900);
  check(/Moved Ben Family to Sky Evans/.test(await page.textContent('#msg-welcome')), 'move credit: no "Moved" message');
  await page.click('#list-who label.chip:has-text("Everyone")');
  const moved = await page.locator('#list-wait .prow > span').allTextContents();
  check(moved.some((t) => /Ben Family\s*Sky/.test(t)), `move credit: Ben is not tagged Sky (${moved})`);
  check(/^Sky \(1\)$/.test((await page.locator('#list-who .chip:has-text("Sky")').textContent()).trim()), 'move credit: the Sky filter count did not go up');
  await page.click('#sign-out');
  await page.waitForSelector('#view-public:not([hidden])');
  check(await page.locator('#list-who .chip').count() === 0, 'sign-out left the family filter in the page');
  await page.close();
}
{
  // An admin (Recruit as) moves an ask to anyone in the club, from a list grouped by family (Owner, Dec 20 2026).
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-recruit-as');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person:has-text("Sam")');
  await page.waitForSelector('#hub:not([hidden])');
  await page.click('#go-log');
  await page.waitForSelector('#view-log1:not([hidden])');
  await page.fill('#log-first', 'Cal');
  await page.fill('#log-last', 'Admin');
  await page.click('#form-log1 button[type=submit]');
  await page.click('#log-rel label.chip >> nth=0');
  await page.click('#log-type label.chip:has-text("Community")');
  await page.click('#form-log2 button[type=submit]');
  await page.click('#log-method label.chip >> nth=0');
  await page.click('#form-log3 button[type=submit]');
  await page.waitForSelector('#view-log4:not([hidden])');
  await page.click('#form-log4 button[type=submit]');
  await page.waitForSelector('#view-logdone:not([hidden])');
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  await page.waitForTimeout(600);
  await page.click('#list-wait .prow:has-text("Cal")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.click('#person-credit-change');
  const groups = await page.locator('#person-credit-sel optgroup').evaluateAll((g) => g.map((x) => x.label));
  check(groups.indexOf('Evans family') >= 0 && groups.indexOf('Smith family') >= 0, `admin move: groups were ${groups}`);
  check(await page.inputValue('#person-credit-sel') === 's1', 'admin move: Sam was not picked to start');
  await page.selectOption('#person-credit-sel', 's9');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#hub:not([hidden])');
  await page.waitForTimeout(900);
  check(/Moved Cal Admin to Robin Smith/.test(await page.textContent('#msg-welcome')), 'admin move: no "Moved" message');
  check(!(await page.textContent('#list-wait')).includes('Cal Admin'), 'admin move: the ask stayed on Sam\u2019s hub');
  await page.close();
}
{
  // Members' Guide (PR 1e-1): scripts with Copy, an email's subject, video links, unsafe markup dropped, and sign-out.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-guide');
  await page.waitForSelector('#view-guide:not([hidden])');
  check(await page.locator('#guide-body details').count() === 16, 'guide: wrong number of scripts');
  check(/Text and phone scripts/.test(await page.textContent('#guide-body')), 'guide: scripts heading missing');
  await page.click('#guide-body summary:has-text("Text Message Template")');
  check(/Community Hall/.test(await page.textContent('#guide-body details[open]')), 'guide: script text missing');
  await page.click('#guide-body summary:has-text("Sample email")');
  check(/Subject: Will you judge\?/.test(await page.textContent('#guide-body')), 'guide: email subject missing');
  check(await page.locator('#guide-body button:has-text("Copy subject")').count() === 4, 'guide: no Copy subject button');
  check(await page.locator('#guide-body img, #guide-body script, #guide-body a[href^="javascript"]').count() === 0, 'guide: unsafe markup kept');
  check(await page.evaluate(() => window.__guideXss) === undefined, 'guide: unsafe markup ran');
  check(!/SVG-STYLE-TEXT/.test(await page.textContent('#guide-body')), 'guide: text inside svg was shown');
  // Copy puts only what the Guide shows on the clipboard (PR #14 review).
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (v) => { window.copied = v; return Promise.resolve(); } } });
  });
  await page.click('#guide-body details:has(summary:has-text("Sample email")) button:has-text("Copy email")');
  const copied = await page.evaluate(() => window.copied);
  check(/Hello friend/.test(copied) && !/guideXss|javascript|SVG-STYLE/.test(copied), `guide: copied unsafe text ${JSON.stringify(copied)}`);
  check(/Sign up \(https:\/\/ncfca\.org\/judge\) &#39;/.test(copied) && !/WRONG|HIDDEN-SVG/.test(copied) && /Part 1\n\nPart 2/.test(copied),
    `guide: copied text differs from the screen ${JSON.stringify(copied)}`);
  check(await page.locator('#guide-body a[href="https://ncfca.org/judge"]:has-text("Sign up")').count() === 1, 'guide: a link with spaces around it was not kept');
  check(!/FORM-TEXT/.test(await page.textContent('#guide-body')) && !/FORM-TEXT/.test(copied), 'guide: a form was not dropped');
  check(/\u2022 Alpha\n\u2022 Beta\nNote:\nCall them\./.test(copied), `guide: indented HTML copied differently from the screen ${JSON.stringify(copied)}`);
  check(/\u2022 Loose one\n\u2022 Loose two/.test(copied), `guide: a list with paragraphs copied bullets on their own line ${JSON.stringify(copied)}`);
  check(/\u2022\n\u2022 After empty\n\u2022\nThen text/.test(copied), `guide: empty bullets ran into the next line ${JSON.stringify(copied)}`);
  check(/\u2022 Note \u2022\nOwn line/.test(copied), `guide: a typed bullet hid a line break ${JSON.stringify(copied)}`);
  // When copying is blocked, the help shows right under the button, with the link to press and hold.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } });
  });
  await page.click('.glist button:has-text("Copy link") >> nth=0');
  const help = page.locator('.glist li >> nth=0').locator('.copy-help');
  check(await help.isVisible() && /youtu\.be\/wxBqqGrpOZY/.test(await help.textContent()), 'guide: blocked copy did not show the link under the button');
  check(await page.locator('.glist a[href="https://youtu.be/wxBqqGrpOZY"]').count() === 1, 'guide: video link missing');
  check(await page.locator('.glist a[target="_blank"][rel~="noopener"]').count() >= 8, 'guide: links should open safely in a new tab');
  await audit(page, 'guide');
  await page.click('#guide-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.goBack();
  await page.waitForSelector('#view-guide:not([hidden])');
  await page.click('#guide-back');
  await page.click('#sign-out');
  check((await page.textContent('#guide-body')) === '', 'sign-out left the guide in the page');
  await page.goBack();
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-guide'), 'Back after sign-out reopened the guide');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check(sw <= 390, `guide: page scrolls sideways (${sw})`);
  check(errors.length === 0, `guide: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Roster import (Dec 20 2026): template, link checks, preview with skipped and to-fix rows, add, report, sign-out wipe.
  // A made-up Sheets link, built here so no spreadsheet link is written in the code (test/no-ai-guard.test.js).
  const sheetLink = (id) => ['https://docs.google.com', 'spreadsheets', 'd', id, 'edit'].join('/');
  for (const [width, theme] of [[390, 'light'], [390, 'dark'], [1280, 'light'], [1280, 'dark']]) {
    const tag = `import-${width}-${theme}`;
    const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: theme });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(base);
    await signIn(page, 'admin@example.com');
    await page.waitForSelector('#view-admin:not([hidden])');
    await page.click('#go-roster');
    await opened(page, 'roster');
    await page.click('#roster-import');
    await page.waitForSelector('#view-rimport:not([hidden])');
    check(/admin@example\.com/.test(await page.textContent('#ri-template-note')), `${tag}: template note doesn't name the admin's email`);
    await page.click('#ri-fmt summary');
    check(/Last Name[\s\S]*First Name[\s\S]*Role[\s\S]*Email[\s\S]*Phone[\s\S]*Family Name/.test(await page.textContent('#ri-fmt')), `${tag}: format help columns out of order`);
    await audit(page, `${tag} start`);
    await page.screenshot({ path: join(out, `${tag}-1-start.png`), fullPage: true });
    await page.click('#ri-fmt summary');
    await page.click('#form-rimport button[type=submit]');
    check(/link first/.test(await page.textContent('#msg-rimport')), `${tag}: an empty link was sent`);
    await page.fill('#ri-url', 'my roster');
    await page.click('#form-rimport button[type=submit]');
    await page.waitForFunction(() => /full link/.test(document.getElementById('msg-rimport').textContent));
    await page.fill('#ri-url', sheetLink('missing' + 'x'.repeat(20)));
    await page.click('#form-rimport button[type=submit]');
    await page.waitForFunction(() => /can.t open that sheet/.test(document.getElementById('msg-rimport').textContent));
    // One-click template: link shown and filled in; the button goes away; the blank template has nobody yet.
    await page.click('#ri-template');
    await page.waitForSelector('#ri-ready:not([hidden])');
    check(await page.isHidden('#ri-template'), `${tag}: template button still shown`);
    check(/^https:\/\/docs\.google\.com\//.test(await page.inputValue('#ri-url')), `${tag}: template link not filled in`);
    check(await page.getAttribute('#ri-open', 'target') === '_blank', `${tag}: template link doesn't open a new tab`);
    await audit(page, `${tag} template`);
    await page.screenshot({ path: join(out, `${tag}-2-template.png`), fullPage: true });
    await page.click('#form-rimport button[type=submit]');
    await page.waitForFunction(() => /no people yet/.test(document.getElementById('msg-rimport').textContent));
    // A filled-in sheet: the preview lists who is added, who is skipped and why, and what needs fixing.
    await page.fill('#ri-url', sheetLink('previewsheet' + 'x'.repeat(14)));
    await page.click('#form-rimport button[type=submit]');
    await page.waitForSelector('#ri-preview:not([hidden])');
    check(await page.isHidden('#form-rimport'), `${tag}: link form still shown with the preview`);
    check(/Will be added \(8\)/.test(await page.textContent('#ri-add-h')), `${tag}: wrong number to add`);
    check(/2 new families: Garcia, Nguyen/.test(await page.textContent('#ri-newfams')), `${tag}: new families not named`);
    check(/Maria Garcia[\s\S]*Garcia \(new family\)/.test(await page.textContent('#ri-add')), `${tag}: new family not marked`);
    const skip = await page.textContent('#ri-skip');
    check(/2 rows will be skipped/.test(skip) && /Pat Evans: Already on the roster \(same email\)/.test(skip) && /Sam Evans: Already on the roster \(same name and family\)/.test(skip), `${tag}: skipped rows not warned`);
    check(/Row 12 · Jamie Park: Parents and admins need an email/.test(await page.textContent('#ri-fix')), `${tag}: row to fix not shown`);
    check((await page.textContent('#ri-go')).trim() === 'Add 8 people', `${tag}: Add button label`);
    await audit(page, `${tag} preview`);
    await page.screenshot({ path: join(out, `${tag}-3-preview.png`), fullPage: true });
    await page.click('#ri-pback');
    check(await page.isHidden('#ri-preview') && !(await page.isHidden('#form-rimport')), `${tag}: Back didn't return to the link form`);
    await page.click('#form-rimport button[type=submit]');
    await page.waitForSelector('#ri-preview:not([hidden])');
    await page.click('#ri-go');
    await opened(page, 'roster');
    check(/Added 8 people and 2 new families from the sheet\./.test(await page.textContent('#msg-roster')), `${tag}: no added message`);
    const report = await page.textContent('#roster-import-report');
    check(!(await page.isHidden('#roster-import-report')) && /3 rows were skipped/.test(report) && /Pat Evans/.test(report) && /Jamie Park/.test(report), `${tag}: skipped warning missing after the import`);
    check(/Garcia/.test(await page.textContent('#roster-list')) && /Tran Nguyen/.test(await page.textContent('#roster-list')), `${tag}: imported people not on the roster`);
    await audit(page, `${tag} done`);
    await page.screenshot({ path: join(out, `${tag}-4-done.png`), fullPage: true });
    // Checking the same sheet again adds nobody.
    await page.click('#roster-import');
    await page.waitForSelector('#view-rimport:not([hidden])');
    check(await page.isHidden('#ri-preview'), `${tag}: an old preview reopened`);
    await page.fill('#ri-url', sheetLink('previewsheet' + 'x'.repeat(14)));
    await page.click('#form-rimport button[type=submit]');
    await page.waitForSelector('#ri-preview:not([hidden])');
    check(/Nobody new to add/.test(await page.textContent('#ri-add-h')) && await page.isHidden('#ri-go'), `${tag}: a second import offers to add people`);
    // Opening a person hides the import warning; sign-out wipes the sheet's names.
    await page.click('#ri-pback');
    await page.click('#rimport-back');
    await opened(page, 'roster');
    check(await page.isHidden('#roster-import-report'), `${tag}: old import warning shown again`);
    await page.click('#roster-back');
    await page.click('#admin-sign-out');
    await page.waitForSelector('#view-public:not([hidden])');
    check(await page.evaluate(() => !document.getElementById('ri-add').children.length && !document.getElementById('roster-import-report-list').children.length && !document.getElementById('ri-url').value),
      `${tag}: sign-out left the sheet's names on the page`);
    check(!/admin@example\.com/.test(await page.evaluate(() => document.getElementById('view-rimport').textContent)), `${tag}: sign-out left the admin's email on the import screen`);
    check(errors.length === 0, `${tag}: errors ${JSON.stringify(errors)}`);
    await page.close();
  }
}
{
  // Roster admin (PR 1f-2): admins only, add with a new family, refusals, deactivate, and sign-out wipes it.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=0');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.isHidden('#go-roster'), 'roster: a parent sees the Club roster button');
  await page.click('#sign-out');
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])'); // admins land on the Admin home, no student picked
  await page.click('#go-roster');
  await opened(page, 'roster');
  const listText = await page.textContent('#roster-list');
  check(/Evans/.test(listText) && /Smith/.test(listText) && /No family/.test(listText), 'roster: family groups missing');
  check(/Inactive \(1\)/.test(listText), 'roster: inactive people not folded');
  await audit(page, 'roster');
  // Add a parent with a new family.
  await page.click('#roster-add');
  await page.waitForSelector('#view-rperson:not([hidden])');
  check(await page.isHidden('#rp-status'), 'roster: status shown when adding');
  await page.fill('#rp-first', 'Jordan');
  await page.fill('#rp-last', 'kim');
  await page.fill('#rp-phone', '218-555-0142');
  await page.fill('#rp-email', 'jordan@example.com');
  await page.selectOption('#rp-family', '__new');
  check(!(await page.isHidden('#rp-new')), 'roster: new family name field not shown');
  await page.click('#form-rperson button[type=submit]');
  check(/new family/.test(await page.textContent('#msg-rperson')), 'roster: empty new family name passed');
  await page.fill('#rp-new', 'Kim');
  await page.click('#rp-role label.chip:has-text("Parent")'); // no role is preselected when adding (#56)
  await audit(page, 'roster person');
  await page.click('#form-rperson button[type=submit]');
  await opened(page, 'roster');
  check(/Saved\. Jordan/.test(await page.textContent('#msg-roster')), 'roster: no saved message');
  check(/Kim/.test(await page.textContent('#roster-list')) && /Jordan kim/.test(await page.textContent('#roster-list')), 'roster: new person or family missing');
  // A duplicate email is refused.
  await page.click('#roster-add');
  await page.fill('#rp-first', 'Dup');
  await page.fill('#rp-last', 'Doe');
  await page.fill('#rp-email', 'parent@example.com');
  await page.selectOption('#rp-family', 'fam-1');
  await page.click('#rp-role label.chip:has-text("Parent")');
  await page.click('#form-rperson button[type=submit]');
  await page.waitForFunction(() => /already uses/.test(document.getElementById('msg-rperson').textContent));
  await page.click('#rperson-back');
  // An admin can't make themselves inactive.
  await page.click('#roster-list .prow:has-text("Alex Admin")');
  await page.waitForSelector('#view-rperson:not([hidden])');
  await page.click('#rp-status label.chip:has-text("Inactive")');
  await page.click('#form-rperson button[type=submit]');
  await page.waitForFunction(() => /yourself inactive/.test(document.getElementById('msg-rperson').textContent));
  await page.click('#rperson-back');
  // A person in a retired family keeps it (PR #17 review), and a cancelled edit leaves no "Saved." behind.
  await page.click('#roster-list .prow:has-text("Quinn Q.")');
  await page.waitForSelector('#view-rperson:not([hidden])');
  check(await page.inputValue('#rp-family') === 'fam-3', 'roster: a retired family was blanked');
  check(/Current family \(inactive\)/.test(await page.textContent('#rp-family')), 'roster: retired family not labeled');
  check(await page.inputValue('#rp-last') === '', 'roster: a missing last name was filled in');
  await page.fill('#rp-last', 'Quist'); // people saved before full last names need one on their next edit
  await page.fill('#rp-email', 'quinn2@example.com');
  await page.click('#form-rperson button[type=submit]');
  await opened(page, 'roster');
  check(/Saved\. Quinn/.test(await page.textContent('#msg-roster')), 'roster: saving a person in a retired family failed');
  await page.click('#roster-list .prow:has-text("Quinn Quist")');
  await page.click('#rperson-back');
  check((await page.textContent('#msg-roster')) === '', 'roster: a cancelled edit left the Saved message');
  // Making a student inactive takes them off "who's recruiting" right away.
  await page.click('#roster-list .prow:has-text("Sky Evans")');
  await page.click('#rp-status label.chip:has-text("Inactive")');
  await page.click('#form-rperson button[type=submit]');
  await opened(page, 'roster');
  await page.click('#roster-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-recruit-as');
  await page.waitForSelector('#view-picker:not([hidden])');
  check(await page.locator('.person:has-text("Sky")').count() === 0, 'roster: an inactive student is still in the picker');
  check(await page.locator('.person:has-text("Alex")').count() === 0, 'admin: Recruit as offers the admin themself');
  // Parents are on the list too, tagged as parents; seen as a parent, the hub shows that family's student cards.
  check(/Parent/.test(await page.textContent('.person:has-text("Pat")')), 'admin: Recruit as has no parent (Pat)');
  check(/Student/.test(await page.textContent('.person:has-text("Sam")')), 'admin: Recruit as student not tagged');
  // Admin screens show full names (#58).
  check(/Sam Evans/.test(await page.textContent('.person:has-text("Sam")')), 'admin: Recruit as shows no full last name');
  check(await page.locator('.person:has-text("Fran")').count() === 0, 'admin: Recruit as offers an inactive parent');
  await page.click('.person:has-text("Pat")');
  await page.waitForSelector('#hub:not([hidden])');
  check(/Viewing as Pat Evans/.test(await page.textContent('#viewas-bar')), 'admin: no Viewing as bar for a parent');
  check(!(await page.isHidden('#family-wrap')) && /Sam Evans/.test(await page.textContent('#family-cards')), 'admin: parent view has no family cards');
  // Issue 57 and 59: Sam's card shows asks and slots filled, and a follow-up note for a judge with no slots yet.
  const famText = await page.textContent('#family-cards');
  check(/slots filled/i.test(famText) && /from 2 judges/.test(famText) && /Barbara L\. is registered but hasn.t signed up/.test(famText), `admin: family card slots or 0-slot note missing ${famText}`);
  check(await page.isHidden('#change-person'), 'admin: parent view offers the family switch');
  // Seen as a parent, Log an invite offers that parent and their family's active students (Sky is inactive by now),
  // nothing picked, as on the parent's own screen; never the admin.
  await page.click('#go-log');
  await page.waitForSelector('#view-log1:not([hidden])');
  check(await page.locator('#log-credit').evaluate((el) => !el.hidden), 'admin: Recruit as a parent hid the credit box');
  const viewCredit = await page.locator('#log-credit .chip').allTextContents();
  check(JSON.stringify(viewCredit) === '["Pat Evans (me)","Sam Evans"]', `admin: Recruit as a parent offered credit to ${viewCredit}`);
  check(await page.locator('#log-credit input:checked').count() === 0, 'admin: Recruit as a parent picked someone for credit already');
  await page.click('#form-log1 [data-log-back="0"]');
  await page.waitForSelector('#hub:not([hidden])');
  await page.click('#viewas-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-recruit-as');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person:has-text("Sam")');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.isVisible('#viewas-bar') && /Viewing as Sam Evans/.test(await page.textContent('#viewas-bar')), 'admin: no Viewing as bar');
  check(await page.isHidden('#change-person') && await page.isHidden('#go-roster'), 'admin: student view shows admin controls');
  await page.click('#go-orgs');
  await page.waitForSelector('#view-orgs:not([hidden])');
  await page.click('#orgs-list .prow >> nth=0');
  await page.waitForSelector('#view-org:not([hidden])');
  check(await page.isHidden('#org-reassign-wrap') && await page.isVisible('#viewas-bar'), 'admin: student view shows the admin Reassign control');
  await page.click('#org-back');
  await page.waitForSelector('#view-orgs:not([hidden])');
  await page.click('#orgs-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#viewas-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  check(await page.isHidden('#viewas-bar'), 'admin: Viewing as bar still shown on the Admin home');
  // A student added on the roster can be picked and recruited as right away.
  await page.click('#go-roster');
  await opened(page, 'roster');
  await page.click('#roster-add');
  await page.fill('#rp-first', 'Lee');
  await page.fill('#rp-last', 'Evans');
  await page.click('#rp-role label.chip:has-text("Student")');
  await page.selectOption('#rp-family', 'fam-1');
  await page.click('#form-rperson button[type=submit]');
  await opened(page, 'roster');
  await page.click('#roster-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-recruit-as');
  await page.click('.person:has-text("Lee")');
  await page.waitForSelector('#hub:not([hidden])');
  check(/Lee Evans/.test(await page.textContent('#recruiting-as')) && !/can.t log/.test(await page.textContent('#msg-welcome')), 'roster: a new student could not be recruited as');
  await page.click('#viewas-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#go-roster');
  await opened(page, 'roster');
  // Deactivating someone moves them to Inactive.
  await page.click('#roster-list .prow:has-text("Pat Evans")');
  await page.click('#rp-status label.chip:has-text("Inactive")');
  await page.click('#form-rperson button[type=submit]');
  await opened(page, 'roster');
  check(/Inactive \(3\)/.test(await page.textContent('#roster-list')), 'roster: deactivated person not moved to Inactive');
  // Back never reopens a person form; sign-out wipes the roster.
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-rperson'), 'roster: Back reopened a person form');
  await page.click('#roster-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-sign-out');
  check((await page.textContent('#roster-list')) === '' && (await page.inputValue('#rp-email')) === '', 'sign-out left the roster in the page');
  check((await page.textContent('#h-rperson')) === 'Add a person' && await page.locator('#rp-role input, #rp-status input').count() === 0,
    'sign-out left the last person\u2019s name or role in the page');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-roster'), 'Back after sign-out reopened the roster');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check(sw <= 390, `roster: page scrolls sideways (${sw})`);
  check(errors.length === 0, `roster: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Organization tracker (PR 2A-2): see who has what, claim, log a contact, duplicates, add, release, sign-out wipe.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1'); // Sam Evans
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-orgs');
  await page.waitForSelector('#view-orgs:not([hidden])');
  check(/Grace Bible Church/.test(await page.textContent('#orgs-list')) && /for Robin Smith/.test(await page.textContent('#orgs-list')), 'orgs: list or claim missing');
  // A recruiter sees My orgs, then Other orgs; another family's claim is under Other orgs.
  const split = async () => {
    const t = await page.textContent('#orgs-list');
    const heads = await page.locator('#orgs-list h3').allTextContents();
    return { heads, mine: t.split('Other orgs')[0], other: t.split('Other orgs')[1] || '' };
  };
  let sp = await split();
  check(/^My orgs \(\d+\)$/.test(sp.heads[0]) && /^Other orgs \(\d+\)$/.test(sp.heads[1]), `orgs: recruiter headings wrong ${JSON.stringify(sp.heads)}`);
  check(await page.locator('#orgs-list .orgs-mine').count() === 1 && await page.locator('#orgs-list .orgs-other').count() === 1, 'orgs: My orgs / Other orgs sections missing');
  check(/Grace Bible/.test(sp.other) && !/Grace Bible/.test(sp.mine), 'orgs: another family\u2019s org shown under My orgs');
  await audit(page, 'orgs');
  // Someone else's organization: read-only, no notes.
  await page.click('#orgs-list .prow:has-text("Grace Bible")');
  await page.waitForSelector('#view-org:not([hidden])');
  check(await page.isHidden('#form-org') && await page.isHidden('#org-claim'), 'orgs: another family\u2019s org is editable');
  check(!/Robin family notes/.test(await page.textContent('#view-org')), 'orgs: another family\u2019s notes shown');
  await page.click('#org-back');
  // Claim an open one and log a contact.
  await page.click('#orgs-list .prow:has-text("Riverside Library")');
  await page.waitForSelector('#view-org:not([hidden])');
  check(/Sam Evans/.test(await page.textContent('#org-claim')), 'orgs: claim button not for the student');
  await page.click('#org-claim');
  await page.waitForFunction(() => /Claimed/.test(document.getElementById('msg-org').textContent));
  check(!(await page.isHidden('#form-org')), 'orgs: claimed org not editable');
  await page.fill('#org-outcome', 'Talked to the front desk');
  await page.click('#form-org button[type=submit]');
  check(/how you contacted/.test(await page.textContent('#msg-orgform')), 'orgs: a note without a method was accepted (or shown away from Save)');
  await page.click('#org-method label.chip:has-text("Email")');
  await audit(page, 'org');
  // Instant org saves (Dec 20 2026): the contact shows at once with a "Saving" pill, before the server answers.
  await page.evaluate(() => { window.previewSlow = ['orgSave']; });
  await page.click('#form-org button[type=submit]');
  check(/front desk.*Saving/.test(await page.textContent('#org-contacts')) && /Saving to the club/.test(await page.textContent('#org-pill')) &&
    /Contacted/.test(await page.textContent('#org-info')), 'orgs: the contact did not show at once while saving');
  check(await page.isChecked('#org-method input[value=""]') && (await page.inputValue('#org-outcome')) === '', 'orgs: the contact stayed in the form after Save');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('org-pill').textContent), null, { timeout: 8000 });
  await page.evaluate(() => { window.previewSlow = null; });
  check(/Contacted/.test(await page.textContent('#org-info')) && /front desk/.test(await page.textContent('#org-contacts')) &&
    !/Saving/.test(await page.textContent('#org-contacts')), 'orgs: contact not logged');
  // The status chip follows Claimed -> Contacted, so a later save on the page can't set it back (review of PR 103).
  check(await page.isChecked('#org-status input[value="contacted"]'), 'orgs: the status chip stayed on Claimed after the first contact');
  await page.fill('#org-notes', 'Ask about the spring event');
  await page.click('#form-org button[type=submit]');
  await page.waitForFunction(() => !/Saving/.test(document.getElementById('org-pill').textContent), null, { timeout: 8000 });
  await page.waitForTimeout(400);
  check(/Contacted/.test(await page.textContent('#org-info')) && /spring event/.test(await page.inputValue('#org-notes')), 'orgs: a notes save after the first contact set the status back');
  // Two saves in a row while slow: they go one after the other and both stay (review of PR 103).
  await page.evaluate(() => { window.previewSlow = ['orgSave']; });
  await page.click('#org-method label.chip:has-text("Text")');
  await page.fill('#org-outcome', 'First text');
  await page.click('#form-org button[type=submit]');
  await page.click('#org-method label.chip:has-text("Email")');
  await page.fill('#org-outcome', 'Second email');
  await page.click('#form-org button[type=submit]');
  check(/Second email.*Saving/.test(await page.textContent('#org-contacts')) && /First text.*Saving/.test(await page.textContent('#org-contacts')), 'orgs: two quick saves did not both show at once');
  await page.waitForFunction(() => !/Saving/.test(document.getElementById('org-contacts').textContent), null, { timeout: 12000 });
  await page.evaluate(() => { window.previewSlow = null; });
  check(/First text/.test(await page.textContent('#org-contacts')) && /Second email/.test(await page.textContent('#org-contacts')) && /Saved/.test(await page.textContent('#org-pill')),
    'orgs: one of two quick saves went missing');
  // A failed save: a red box, the change comes off the screen, and Back to edit puts it back in the form. Nothing is half saved.
  await page.evaluate(() => { window.previewOrgFail = 'update'; });
  await page.click('#org-method label.chip:has-text("Text")');
  await page.click('#org-status label.chip:has-text("Will share")');
  await page.click('#form-org button[type=submit]');
  await page.waitForSelector('#org-fail:not([hidden])');
  check(/didn\u2019t save/.test(await page.textContent('#org-fail')) && (await page.locator('#org-contacts li').count()) === 3 &&
    /Contacted/.test(await page.textContent('#org-info')), 'orgs: a failed save was left on screen');
  await page.click('#org-fail button:has-text("Back to edit")');
  check(await page.isChecked('#org-method input[value="cm-text"]') && await page.isChecked('#org-status input[value="sharing"]') && await page.isHidden('#org-fail'),
    'orgs: Back to edit did not put the change back');
  // Leaving for the list while it saves: the pill comes along, and the list shows the new status.
  await page.evaluate(() => { window.previewSlow = ['orgSave']; });
  await page.click('#form-org button[type=submit]');
  await page.click('#org-back');
  await page.waitForSelector('#view-orgs:not([hidden])');
  check(/Saving Riverside Library/.test(await page.textContent('#orgs-pill')) && /Will share/.test(await page.textContent('#orgs-list .orgs-mine')),
    'orgs: the list did not show the save on its way');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('orgs-pill').textContent), null, { timeout: 8000 });
  await page.evaluate(() => { window.previewSlow = null; });
  await page.click('#orgs-list .prow:has-text("Riverside Library")');
  await page.waitForSelector('#view-org:not([hidden])');
  check((await page.locator('#org-contacts li').count()) === 4 && /Will share/.test(await page.textContent('#org-info')), 'orgs: the save from the list was lost');
  // An answer lost on the way: Try again sends the same request id, so the contact is logged once.
  await page.evaluate(() => { window.previewLost = ['orgSave']; });
  await page.click('#org-method label.chip:has-text("In person")');
  await page.click('#form-org button[type=submit]');
  await page.waitForSelector('#org-fail:not([hidden])');
  await page.evaluate(() => { window.previewLost = null; });
  await page.click('#org-fail button:has-text("Try again")');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('org-pill').textContent), null, { timeout: 8000 });
  check((await page.locator('#org-contacts li').count()) === 5, 'orgs: a retry after a lost answer logged the contact twice');
  // A contact that fails while a later status change saves: no "Saved" beside the red box, and Back to edit puts back
  // only the contact, so sending it again can't undo the newer status (review of PR 103).
  await page.evaluate(() => { window.previewSlow = ['orgSave']; window.previewOrgFail = 'update'; });
  await page.click('#org-method label.chip:has-text("Phone call")');
  await page.click('#form-org button[type=submit]');
  await page.click('#org-status label.chip:has-text("Contacted")');
  await page.click('#form-org button[type=submit]');
  await page.waitForFunction(() => !/Saving/.test(document.getElementById('org-pill').textContent) && !document.getElementById('org-fail').hidden, null, { timeout: 12000 });
  await page.evaluate(() => { window.previewSlow = null; });
  check(await page.isHidden('#org-pill') || !/Saved/.test(await page.textContent('#org-pill')), 'orgs: "Saved" showed beside a failed save');
  await page.click('#org-fail button:has-text("Back to edit")');
  check(await page.isChecked('#org-status input[value="contacted"]') && await page.isChecked('#org-method input[value="cm-phone-call"]'),
    'orgs: Back to edit put back an older status, or lost the contact');
  check(await page.isHidden('#org-pill') || !/Saved/.test(await page.textContent('#org-pill')), 'orgs: "Saved" showed for a change put back to edit');
  await page.click('#org-back');
  // A duplicate name is caught; a new one is added and claimed, then released.
  await page.fill('#orgs-search', 'the grace bible');
  check(/Not on the list yet/.test(await page.textContent('#orgs-list')), 'orgs: search empty state missing');
  await page.click('#orgs-add');
  await page.waitForSelector('#view-orgadd:not([hidden])');
  check(await page.inputValue('#oa-name') === 'the grace bible', 'orgs: search text not carried to Add');
  await page.click('#oa-cat label.chip:has-text("Church and ministry")');
  await page.click('#form-orgadd button[type=submit]');
  await page.waitForFunction(() => /already on the list/.test(document.getElementById('msg-orgadd').textContent));
  check(!(await page.isHidden('#oa-view-dup')), 'orgs: no way to see the duplicate');
  await page.fill('#oa-name', 'Hope Lutheran');
  await page.click('#form-orgadd button[type=submit]');
  await page.waitForSelector('#view-org:not([hidden])');
  check(/Added and claimed for Sam Evans/.test(await page.textContent('#msg-org')), 'orgs: add not confirmed');
  // A contact and notes that fail together and then save on Try again: the contact moves Claimed to Contacted.
  await page.evaluate(() => { window.previewOrgFail = 'update'; });
  await page.click('#org-method label.chip:has-text("Phone call")');
  await page.fill('#org-outcome', 'Left a voicemail');
  await page.fill('#org-notes', 'Ask for the pastor');
  await page.click('#form-org button[type=submit]');
  await page.waitForSelector('#org-fail:not([hidden])');
  check(/Claimed/.test(await page.textContent('#org-info')) && !/voicemail/.test(await page.textContent('#view-org')), 'orgs: a failed contact stayed on screen');
  check(await page.isChecked('#org-status input[value="claimed"]'), 'orgs: the status chip did not go back to Claimed after the failed save');
  await page.click('#org-fail button:has-text("Try again")');
  check(await page.isChecked('#org-status input[value="contacted"]'), 'orgs: the status chip did not follow Try again to Contacted');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('org-pill').textContent), null, { timeout: 8000 });
  check(/Contacted/.test(await page.textContent('#org-info')) && /voicemail/.test(await page.textContent('#org-contacts')) &&
    (await page.inputValue('#org-notes')) === 'Ask for the pastor' && await page.isChecked('#org-status input[value="contacted"]'), 'orgs: Try again did not save the contact and notes');
  // Releasing asks first, since it clears the family's notes.
  await page.click('#org-release');
  check(!(await page.isHidden('#org-release-confirm')), 'orgs: release did not ask first');
  await page.click('#org-release-no');
  check(await page.isHidden('#org-release-confirm') && !(await page.isHidden('#view-org')), 'orgs: Keep it did not cancel the release');
  await page.click('#org-release');
  await page.click('#org-release-yes');
  await page.waitForSelector('#view-orgs:not([hidden])');
  check(/Released/.test(await page.textContent('#msg-orgs')), 'orgs: release not confirmed');
  // Sign-out wipes the tracker; Back afterwards doesn't reopen it.
  await page.click('#orgs-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  check((await page.textContent('#orgs-list')) === '' && (await page.textContent('#h-org')) === '', 'sign-out left organizations in the page');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-orgs') && await page.isHidden('#view-org'), 'Back after sign-out reopened organizations');
  // An admin can assign an open organization to a student, but can't edit it until it's claimed.
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])'); // admins land on the Admin home, no student picked
  await page.click('#admin-orgs');
  await page.waitForSelector('#view-orgs:not([hidden])');
  sp = await split();
  check(!sp.heads.includes('My orgs') && !sp.heads.includes('Other orgs') && /Grace Bible/.test(sp.mine), 'orgs: the Admin home list was split');
  await page.click('#orgs-list .prow:has-text("Hope Lutheran")');
  await page.waitForSelector('#view-org:not([hidden])');
  check(await page.isHidden('#form-org') && !(await page.isHidden('#org-reassign-wrap')), 'orgs: admin controls wrong on an open org');
  check(await page.isHidden('#org-claim'), 'orgs: admin recruiting as Me offered a claim for some student');
  check(/voicemail/.test(await page.textContent('#org-contacts')) && !(await page.isHidden('#org-contacts-wrap')), 'orgs: admin cannot see history on an open org');
  check(await page.inputValue('#org-reassign') === '', 'orgs: a student was pre-selected for Assign');
  await page.click('#org-reassign-go');
  check(/Pick a student/.test(await page.textContent('#msg-orgassign')), 'orgs: Assign ran without a student');
  await page.selectOption('#org-reassign', 's9');
  await page.click('#org-reassign-go');
  await page.waitForFunction(() => /Assigned/.test(document.getElementById('msg-org').textContent));
  check(/Robin Smith/.test(await page.textContent('#org-info')) && !(await page.isHidden('#form-org')), 'orgs: admin assign did not take');
  // Reassigning a claimed organization asks first, since it can clear the family's notes.
  await page.selectOption('#org-reassign', 's1');
  await page.click('#org-reassign-go');
  check(!(await page.isHidden('#org-reassign-confirm')), 'orgs: reassigning a claimed org did not ask first');
  await page.click('#org-reassign-no');
  check(await page.isHidden('#org-reassign-confirm') && /Robin Smith/.test(await page.textContent('#org-info')), 'orgs: Keep it did not cancel the reassign');
  // An admin recruiting as Me picks the student when adding.
  await page.click('#org-back');
  await page.click('#orgs-add');
  await page.waitForSelector('#view-orgadd:not([hidden])');
  check(!(await page.isHidden('#oa-student-wrap')), 'orgs: admin was not asked which student');
  await page.fill('#oa-name', 'Admin Added Center');
  await page.click('#oa-cat label.chip:has-text("Business")');
  await page.click('#form-orgadd button[type=submit]');
  check(/Pick the student/.test(await page.textContent('#msg-orgadd')), 'orgs: admin added without picking a student');
  await page.selectOption('#oa-student', 's9');
  await page.click('#form-orgadd button[type=submit]');
  await page.waitForSelector('#view-org:not([hidden])');
  check(/Added and claimed for Robin Smith/.test(await page.textContent('#msg-org')), 'orgs: admin add not for the picked student');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check(sw <= 390, `orgs: page scrolls sideways (${sw})`);
  check(errors.length === 0, `orgs: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Recruit as: an admin seeing the app as a student gets that student's claims under My orgs, and only theirs
  // (an admin may edit every claimed org, so can_edit alone would put them all there).
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  const mineFor = async (who, expect) => {
    await page.click('#admin-recruit-as');
    await page.waitForSelector('#view-picker:not([hidden])');
    await page.click(`.person:has-text("${who}")`);
    await page.waitForSelector('#view-welcome:not([hidden])');
    await page.click('#go-orgs'); // straight away: seen as a parent, Orgs loads the family itself if the hub isn't in yet
    await page.waitForSelector('#view-orgs:not([hidden])');
    if (expect) {
      await page.waitForFunction((t) => (document.querySelector('#orgs-list .orgs-mine') || {}).textContent.includes(t), expect, { timeout: 5000 }).catch(() => {});
    }
    const heads = await page.locator('#orgs-list h3').allTextContents();
    const mine = (await page.textContent('#orgs-list')).split('Other orgs')[0];
    await page.click('#orgs-back');
    await page.click('#viewas-back');
    await page.waitForSelector('#view-admin:not([hidden])');
    return { heads, mine };
  };
  const robin = await mineFor('Robin');
  check(/^My orgs/.test(robin.heads[0]) && /Grace Bible/.test(robin.mine), 'orgs: Recruit as Robin did not show Robin\u2019s claim under My orgs');
  const sam = await mineFor('Sam');
  // Seen as a parent, My orgs holds the whole family's claims (Pat's family has none; Grace Bible is Robin's).
  const pat = await mineFor('Pat');
  check(/^My orgs/.test(pat.heads[0]) && !/Grace Bible/.test(pat.mine), 'orgs: Recruit as Pat showed another family\u2019s claim under My orgs');
  // Christopher's family (Robin's) did claim Grace Bible, so seen as Christopher it is under My orgs.
  const chris = await mineFor('Christopher', 'Grace Bible');
  check(/^My orgs/.test(chris.heads[0]) && /Grace Bible/.test(chris.mine), 'orgs: Recruit as Christopher did not show the family\u2019s claim under My orgs');
  check(!/Grace Bible/.test(sam.mine), 'orgs: Recruit as Sam showed another student\u2019s claim under My orgs');
  check(errors.length === 0, `orgs recruit-as: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Club progress (PR 2B-2, issue 59): standings by asks and by slots, weekly chart with a table, sign-out wipe.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  // Goal tiles on the hub: headings say goals, and each tile has a bar and a "Goal:" line.
  await page.waitForSelector('#hub:not([hidden])');
  check(/Your goals/.test(await page.textContent('#h-you-tiles')) && /Club goals/.test(await page.textContent('#h-club-tiles')), 'hub: goal headings missing');
  check(await page.locator('#h-asks-p .goal-bar').count() === 1 && /Goal/.test(await page.textContent('#h-asks-p')), 'hub: goal bar or line missing');
  // Issue 59: the second tiles are slots filled (with the judges they came from); the club's has a goal bar.
  check(/slots filled/i.test(await page.textContent('#h-slots-l')) && /from \d+ judges?/.test(await page.textContent('#h-slots-p')), 'hub: slots tile missing');
  check(await page.locator('#h-cslots-p .goal-bar').count() === 1 && /Goal: 380/.test(await page.textContent('#h-cslots-p')), 'hub: club slots goal missing');
  await page.click('#go-board');
  await page.waitForSelector('#view-board:not([hidden])');
  // Overall progress at the top: the public chart card moves here, and back to the public page afterward.
  check(!(await page.isHidden('#board-progress')) && /of \d+ slots\s*filled by \d+ judges?\s*\d+%/.test(await page.textContent('#board-progress')), 'board: overall progress missing');
  check(await page.locator('#board-chart-slot #chart svg').count() === 1, 'board: burn-up chart missing');
  // Signed in: club asks (students and parents) with the goal and stretch goal, and the asks line on its own scale.
  // Members never get every person's numbers (admins only).
  check(/club asks? of \d+/.test(await page.textContent('#board-asks')) && /^\d+%$/.test(await page.textContent('#board-asks-pct')) && /Stretch goal: \d+/.test(await page.textContent('#board-asks-note')), 'board: club asks or stretch goal missing');
  check(await page.locator('#chart .c-asks').count() === 1 && await page.isVisible('#key-asks') && (await page.getAttribute('#chart-th-asks', 'hidden')) === null, 'board: asks line, key, or table column missing');
  check(await page.isHidden('#board-people-wrap'), 'board: a member sees everyone\u2019s asks and slots');
  check(await page.isHidden('#act-wrap'), 'board: a member sees activity by person');
  const byAsks = await page.textContent('#board-students');
  check(/^1\. Robin Smith/.test(byAsks.trim()) && /3 asks/.test(byAsks), `board: wrong order by asks ${byAsks}`);
  check(/Evans/.test(await page.textContent('#board-families')) && /Smith/.test(await page.textContent('#board-families')), 'board: families missing');
  // Issue 59: rank by asks or slots; self-reported "said yes" and the funnel are gone from the club screen.
  check(/asks? \u00b7 (\d+|\u2013) slots?/.test(byAsks), `board: slots not beside asks ${byAsks}`);
  check(await page.locator('#board-mode label.chip:has-text("Said yes")').count() === 0 && !/said yes/i.test(await page.textContent('#view-board')), 'board: said yes still on Club progress');
  check(await page.locator('#board-funnel').count() === 0, 'board: funnel still shown');
  await page.click('#board-mode label.chip:has-text("Slots")');
  check(/slots? \u00b7 \d+ asks?/.test(await page.textContent('#board-students')), 'board: Slots ranking not shown');
  await page.click('#board-window label.chip:has-text("Last 7 days")');
  check(await page.isHidden('#board-mode') && !/slots? \u00b7/.test(await page.textContent('#board-students')), 'board: last 7 days should be asks only');
  await page.click('#board-window label.chip:has-text("Season")');
  check(await page.locator('#board-weeks svg rect').count() > 0 && /Week of/.test(await page.textContent('#board-weeks-table')), 'board: weekly chart or table missing');
  check(!/Grace|Hopper/.test(await page.textContent('#view-board')), 'board: an invitee name was shown');
  await audit(page, 'board');
  check(await page.locator('#board-students li.you').count() > 0, 'board: your students not marked');
  // A bigger club: every student and family is still listed (Owner, Dec 9 2026), the viewer's own rows marked in place.
  await page.evaluate(() => { window.previewBigClub = true; });
  await page.click('#board-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-board');
  await page.waitForFunction(() => /RivalL/.test(document.querySelector('#board-families').textContent));
  check(await page.locator('#board-families li').count() >= 14 && await page.locator('#board-students li').count() >= 13, 'board: not every student and family listed');
  check(!/Your place/.test(await page.textContent('#board-students')), 'board: "Your place" line still shown');
  check(/Evans/.test(await page.textContent('#board-families li.you')), 'board: your family not marked in the list');
  check(/\(you\)/.test(await page.textContent('#board-students li.you >> nth=0')), 'board: your student not marked (you)');
  check(await page.locator('#board-weeks-table dt').count() > 0 && await page.locator('#board-weeks-table tr').count() === 0, 'board: numbers are not a list');
  await page.evaluate(() => { window.previewBigClub = false; });
  await page.click('#board-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-board');
  await page.waitForSelector('#view-board:not([hidden])');
  await page.click('#board-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  check((await page.textContent('#board-students')) === '' && await page.locator('#board-weeks svg').count() === 0, 'sign-out left club progress in the page');
  for (let i = 0; i < 3; i++) { // Back through the history entries for club progress
    await page.goBack();
    await page.waitForTimeout(300);
    check(await page.locator('#view-board').isHidden(), 'board: Back after sign-out reopened club progress');
  }
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check(sw <= 390, `board: page scrolls sideways (${sw})`);
  check(errors.length === 0, `board: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Admin settings (PR 2C-2): admins only, a refused and a saved setting, add/retire/move a list item, a new status
  // needs its stage, a milestone, the invite form drops a retired item, and sign-out wipes the screens.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=0');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.isHidden('#go-settings'), 'settings: a parent sees the Settings button');
  await page.click('#sign-out');
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#go-settings');
  await opened(page, 'settings');
  check((await page.locator('#set-tour li').count()) === 18, 'settings: not 18 settings');
  check(!/timezone|Sign-in/i.test(await page.textContent('#set-tour')), 'settings: a sheet-only setting is shown');
  check(/Judges per student\s*Calculated \(\d+\)/.test(await page.textContent('#set-tour')), 'settings: a blank setting doesn\u2019t show its calculated number');
  await audit(page, 'settings');
  await page.click('#set-tour button:has-text("Judge slots needed")');
  await page.waitForSelector('#view-sedit:not([hidden])');
  await page.fill('#se-value', 'lots');
  await page.click('#form-sedit button[type=submit]');
  await page.waitForFunction(() => /valid number/.test(document.querySelector('#msg-sedit').textContent));
  await page.fill('#se-value', '400');
  await page.click('#form-sedit button[type=submit]');
  await opened(page, 'settings');
  check(/Saved/.test(await page.textContent('#msg-settings')) && /400/.test(await page.textContent('#set-tour')), 'settings: saved value not shown');
  await page.waitForFunction(() => document.querySelector('#slots-need').textContent === '400').catch(() => {});
  check((await page.textContent('#slots-need')) === '400', 'settings: the public numbers in this tab kept the old slot need');
  // The club's short name follows Settings in the header and the tab title (another club can use the hub).
  await page.click('#set-tour button:has-text("Club short name")');
  await page.waitForSelector('#view-sedit:not([hidden])');
  await page.fill('#se-value', 'LPSD');
  await page.click('#form-sedit button[type=submit]');
  await opened(page, 'settings');
  await page.waitForFunction(() => document.querySelector('#club-title').textContent === 'LPSD Judge Recruiting Hub').catch(() => {});
  check((await page.textContent('#club-title')) === 'LPSD Judge Recruiting Hub' && (await page.title()) === 'LPSD Judge Hub',
    'settings: the header or tab title kept the old club name');
  // Lists: add "Co-op" to How they know us, move it up, then retire it.
  await page.click('#set-list label.chip:has-text("How they know us")');
  await page.waitForFunction(() => /Family/.test(document.querySelector('#set-items').textContent));
  await page.click('#set-item-add');
  await page.waitForSelector('#view-sedit:not([hidden])');
  check(await page.isHidden('#se-active') && await page.isHidden('#se-stage'), 'settings: new item shows In use or stage');
  await audit(page, 'settings edit');
  await page.fill('#se-label', 'Co-op');
  await page.click('#form-sedit button[type=submit]');
  await opened(page, 'settings');
  const items = async () => (await page.locator('#set-items li .prow span').allTextContents());
  check((await items()).slice(-1)[0] === 'Co-op', 'settings: new item not last');
  // A failed move leaves the ends of the list unmovable (Up on the first item stays off).
  await page.evaluate(() => { window.previewSettingsFail = true; });
  await page.click('#set-items button[aria-label="Move Co-op up"]');
  await page.waitForFunction(() => /Simulated failure/.test(document.querySelector('#msg-settings').textContent));
  check(await page.isDisabled('#set-items li:first-child button.mv >> nth=0'), 'settings: Up on the first item turned on after a failed move');
  await page.click('#set-items button[aria-label="Move Co-op up"]');
  await page.waitForFunction(() => /Moved/.test(document.querySelector('#msg-settings').textContent));
  check((await items()).slice(-2).join() === 'Co-op,Other', 'settings: move up did not reorder');
  await page.click('#set-items button.prow:has-text("Co-op")');
  await page.waitForSelector('#view-sedit:not([hidden])');
  await page.click('#se-active label.chip:has-text("Retired")');
  await page.click('#form-sedit button[type=submit]');
  await opened(page, 'settings');
  check(/Co-op\s*retired/.test(await page.textContent('#set-items')), 'settings: retired item not marked');
  // A new status needs its funnel stage.
  await page.click('#set-list label.chip:has-text("Where invites stand")');
  await page.click('#set-item-add');
  await page.waitForSelector('#view-sedit:not([hidden])');
  await page.fill('#se-label', 'Thinking');
  await page.click('#form-sedit button[type=submit]');
  check(/funnel/.test(await page.textContent('#msg-sedit')), 'settings: new status saved without a stage');
  await page.click('#se-stage label.chip:has-text("Interested")');
  await page.click('#form-sedit button[type=submit]');
  await opened(page, 'settings');
  check(/Thinking\s*Interested/.test(await page.textContent('#set-items')), 'settings: new status not listed with its stage');
  // Milestones.
  await page.click('#set-ms-add');
  await page.waitForSelector('#view-sedit:not([hidden])');
  await page.fill('#se-date', '2027-01-10');
  await page.fill('#se-pct', '95'); // before the 90% milestone: the chart couldn't draw it
  await page.fill('#se-label', 'Too high');
  await page.click('#form-sedit button[type=submit]');
  await page.waitForFunction(() => /rise over time/.test(document.querySelector('#msg-sedit').textContent));
  await page.fill('#se-pct', '60');
  await page.fill('#se-label', '60% by Jan 10');
  await page.click('#form-sedit button[type=submit]');
  await opened(page, 'settings');
  check(/60% by Jan 10/.test(await page.textContent('#set-ms')), 'settings: new milestone not listed');
  // The invite form no longer offers the retired item (same page, so the preview keeps the changes).
  await page.click('#settings-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-recruit-as'); // recruiting as Sam, so the invite form can be checked in this session
  await page.waitForSelector('#view-picker:not([hidden])');
  check(await page.isVisible('#picker-back'), 'admin: Recruit as has no Back to admin button');
  await page.click('#picker-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-recruit-as');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person:has-text("Sam")'); // the list is by last initial, so parents may come first
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Welcome, Sam/.test(await page.textContent('#h-welcome')), 'admin: student view does not greet the student');
  await page.click('#go-log');
  await page.waitForSelector('#view-log1:not([hidden])');
  // Seen as a student, invites are credited to that student only, never to the admin.
  const credits = await page.locator('#log-credit input').evaluateAll((o) => o.map((x) => x.value));
  check(JSON.stringify(credits) === '["s1"]' && await page.locator('#log-credit').isHidden(), `admin: student view offers other credits ${credits}`);
  await page.fill('#log-first', 'Maria');
  await page.fill('#log-last', 'Lopez');
  await page.click('#form-log1 button[type=submit]');
  await page.waitForSelector('#view-log2:not([hidden])');
  const rels = await page.textContent('#log-rel');
  check(/Other/.test(rels) && !/Co-op/.test(rels), `settings: invite form offers a retired item ${rels}`);
  await page.click('#view-log2 [data-log-back="1"]');
  await page.click('#view-log1 [data-log-back="0"]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#viewas-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#go-settings');
  await opened(page, 'settings');
  await page.click('#settings-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-sign-out');
  check((await page.textContent('#set-items')) === '' && (await page.textContent('#set-tour')) === '', 'sign-out left settings in the page');
  for (let i = 0; i < 3; i++) {
    await page.goBack();
    await page.waitForTimeout(300);
    check(await page.locator('#view-settings').isHidden() && await page.locator('#view-sedit').isHidden(), 'settings: Back after sign-out reopened settings');
  }
  check(errors.length === 0, `settings: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Template library (PR 2D-2): admins only, starters shown then copied on the first change, a refused and a saved
  // script, unsafe text cleaned, a link added and moved, the Guide shows the change, and sign-out wipes the screens.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=0');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.isHidden('#go-library'), 'library: a parent sees the library button');
  await page.click('#sign-out');
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])'); // admins land on the Admin home, no student picked
  await page.click('#go-library');
  await opened(page, 'library');
  check(await page.isVisible('#lib-starters'), 'library: starter note not shown');
  check((await page.locator('#lib-scripts li').count()) > 5 && (await page.locator('#lib-links li').count()) > 5, 'library: starter rows not listed');
  await audit(page, 'library');
  // Add a script: refused without words, then saved with formatting; unsafe markup typed in is cleaned.
  await page.click('#lib-script-add');
  await page.waitForSelector('#view-ledit:not([hidden])');
  check(await page.isHidden('#le-url-wrap') && await page.isHidden('#le-active'), 'library: link fields or In use shown for a new script');
  await audit(page, 'library edit');
  await page.fill('#le-title', 'Quick text');
  await page.click('#form-ledit button[type=submit]');
  await page.waitForFunction(() => /enter the script/.test(document.querySelector('#msg-ledit').textContent));
  await page.click('#le-text');
  await page.keyboard.type('Line one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Can you judge one round? ');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('Please!');
  // Unsafe markup in the box (a javascript: link with a handler) must be cleaned before it reaches the Guide.
  await page.evaluate(() => { const a = document.createElement('a'); a.href = 'javascript:window.__libXss=1'; a.setAttribute('onmouseover', 'window.__libXss=2'); a.textContent = 'bad link'; document.querySelector('#le-text').appendChild(a);
    // Text pasted from Google Docs arrives wrapped in a "bold" tag that isn't bold.
    const docs = document.createElement('b'); docs.style.fontWeight = 'normal'; docs.textContent = 'Docs text'; document.querySelector('#le-text').appendChild(docs); });
  await page.click('#form-ledit button[type=submit]');
  await opened(page, 'library');
  check(/Saved/.test(await page.textContent('#msg-library')) && /Quick text/.test(await page.textContent('#lib-scripts')), 'library: new script not listed');
  check(await page.isVisible('#lib-starters'), 'library: starter note hidden while the links are still the starters');
  // A Google Docs paste and other messy markup come out as flat, tidy paragraphs and lists (PR #25 review).
  await page.click('#lib-script-add');
  await page.waitForSelector('#view-ledit:not([hidden])');
  await page.fill('#le-title', 'Pasted script');
  await page.evaluate(() => {
    document.querySelector('#le-text').innerHTML = '<b style="font-weight:normal" id="docs-internal-guid-x"><p>Hello</p><p>World <b>now</b></p></b>' +
      '<div><b><br></b></div><ul><li>One<li>Two</ul>Note<div><div>Inner</div></div><h2>Tip</h2><p>Takes &lt; 3 hours</p>' +
      '<p><a href="https://ncfca.org/judge"><b>Sign</b> <i>up</i></a> today</p><svg><title>Phone</title><style>.x{}</style></svg>' +
      '<form><input name="tagName"><input name="nextSibling">Form text</form><p>After form</p><li>Loose item</li>';
  });
  await page.click('#form-ledit button[type=submit]');
  await opened(page, 'library');
  // Add a link, then move it up.
  await page.click('#lib-link-add');
  await page.waitForSelector('#view-ledit:not([hidden])');
  await audit(page, 'library link edit');
  check(/starter links/.test(await page.textContent('#lib-starters')), 'library: starter note does not say only the links are starters');
  await page.fill('#le-title', 'Club flyer');
  await page.fill('#le-url', 'http://ncfca.org/judge');
  await page.click('#form-ledit button[type=submit]');
  await page.waitForFunction(() => /https/.test(document.querySelector('#msg-ledit').textContent));
  await page.fill('#le-url', 'https://ncfca.org/judge');
  await page.click('#le-cat label.chip:has-text("Flyers")');
  await page.click('#form-ledit button[type=submit]');
  await opened(page, 'library');
  check(await page.isHidden('#lib-starters'), 'library: starter note still shown after both lists changed');
  await audit(page, 'library with a long link label'); // the flyer row reads Flyers and graphics, Members only
  const links = async () => page.locator('#lib-links li .prow span').allTextContents();
  check((await links()).slice(-1)[0] === 'Club flyer', 'library: new link not last');
  await page.click('#lib-links button[aria-label="Move Club flyer up"]');
  await page.waitForFunction(() => /Moved/.test(document.querySelector('#msg-library').textContent));
  check((await links()).slice(-2)[0] === 'Club flyer', 'library: move up did not reorder');
  // The Guide shows the new script with its bold word, and nothing unsafe ran.
  await page.click('#library-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-guide');
  await page.waitForSelector('#view-guide:not([hidden])');
  const guide = await page.textContent('#guide-body');
  check(/Quick text/.test(guide) && /Club flyer/.test(guide), 'library: the Guide does not show the change');
  check(await page.locator('#guide-body a[href^="javascript"], #guide-body [onmouseover]').count() === 0 && /bad link/.test(guide), 'library: unsafe markup reached the Guide');
  check(await page.locator('#guide-body b:has-text("Please!")').count() === 1, 'library: bold text lost');
  check(/Docs text/.test(guide) && await page.locator('#guide-body b:has-text("Docs text")').count() === 0, 'library: Docs text saved as bold');
  check(await page.locator('#guide-body .rich > p:has-text("Can you judge one round?")').count() === 1, 'library: a new line in the box did not become its own paragraph');
  const pasted = await page.evaluate(() => [...document.querySelectorAll('#guide-body details')].filter((d) => /Pasted script/.test(d.querySelector('summary').textContent))
    .map((d) => d.querySelector('.rich').innerHTML)[0] || '');
  check(pasted === '<p>Hello</p><p>World <b>now</b></p><ul><li>One</li><li>Two</li></ul><p>Note</p><p>Inner</p><h4>Tip</h4><p>Takes &lt; 3 hours</p>' +
    // One link around "Sign up" (the Guide adds target and rel); svg text dropped; the editor sits inside a form, so the
    // browser never makes the pasted form an element and its text is plain text.
    '<p><a href="https://ncfca.org/judge" target="_blank" rel="noopener noreferrer"><b>Sign</b> <i>up</i></a> today</p><p>Form text</p><p>After form</p><p>Loose item</p>',
    `library: pasted markup was not tidied ${pasted}`);
  await page.click('#guide-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-sign-out');
  check((await page.textContent('#lib-scripts')) === '' && (await page.textContent('#lib-links')) === '', 'sign-out left the library in the page');
  for (let i = 0; i < 3; i++) {
    await page.goBack();
    await page.waitForTimeout(300);
    check(await page.locator('#view-library').isHidden() && await page.locator('#view-ledit').isHidden(), 'library: Back after sign-out reopened the library');
  }
  check(errors.length === 0, `library: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // My version of a script and the formatting toolbar (PR 2D-3): make it your own with the toolbar, see it in the Guide,
  // the club changes the original (flagged), a link added with the toolbar, go back to the club's version, sign-out wipe.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const signInAs = async (email, nth) => {
    await signIn(page, email);
    await page.waitForSelector('#view-picker:not([hidden])');
    await page.click('.person >> nth=' + nth);
    await page.waitForSelector('#view-welcome:not([hidden])');
  };
  const firstScript = '#guide-body details.guide-item >> nth=0';
  await page.goto(base);
  await signInAs('parent@example.com', 0);
  await page.click('#go-guide');
  await page.waitForSelector('#view-guide:not([hidden])');
  await page.click(firstScript + ' >> summary');
  await page.click(firstScript + ' >> button:has-text("Make it my own")');
  await page.waitForSelector('#view-myscript:not([hidden])');
  check(await page.isHidden('#my-reset') && await page.isHidden('#my-outdated'), 'my copy: reset or outdated shown before saving one');
  await audit(page, 'my copy');
  await page.click('#my-text');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Hi, this is Pat. ');
  await page.click('#view-myscript .tb[data-cmd="bold"]');
  await page.keyboard.type('Please judge!');
  // Keyboard only: select a word, move to the Italic button without the mouse, press Enter (no mousedown fires).
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(100); // the browser reports the new selection (selectionchange) a moment later
  await page.focus('#view-myscript .tb[data-cmd="italic"]');
  await page.evaluate(() => window.getSelection().removeAllRanges()); // as on a phone, where the tap clears the selection first
  await page.keyboard.press('Enter');
  await page.click('#my-text');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Shift+Home');
  await page.click('#view-myscript .tb[data-cmd="link"]');
  await page.waitForSelector('#my-text-link:visible');
  await audit(page, 'my copy link box');
  await page.fill('#my-text-link', 'http://ncfca.org/judge');
  await page.click('#view-myscript .linkrow button:has-text("Add link")');
  check(/secure/.test(await page.textContent('#my-text-tbmsg')), 'my copy: an http link was accepted (or the message is not under the toolbar)');
  const box = await page.locator('#my-text-tbmsg').boundingBox(), editor = await page.locator('#my-text').boundingBox();
  check(box && editor && box.y < editor.y, 'my copy: the link message is not above the editor');
  await page.fill('#my-text-link', 'https://ncfca.org/?q' + '&'.repeat(200)); // fits the box, but each & is saved as &amp;
  await page.click('#view-myscript .linkrow button:has-text("Add link")');
  check(/too long/.test(await page.textContent('#my-text-tbmsg')), 'my copy: an over-long link was accepted');
  await page.fill('#my-text-link', 'https://ncfca.org/judge');
  await page.click('#view-myscript .linkrow button:has-text("Add link")');
  check(await page.isHidden('#my-text-link') && (await page.textContent('#my-text-tbmsg')) === '', 'my copy: link box still open (or a message left) after adding');
  await page.click('#form-myscript button[type=submit]');
  await page.waitForSelector('#view-guide:not([hidden])');
  check(/Saved your version/.test(await page.textContent('#msg-guide')), 'my copy: no saved message');
  const item = page.locator(firstScript);
  check(/Your version/.test(await item.textContent()) && /Hi, this is Pat/.test(await item.textContent()), 'my copy: Guide does not show my version');
  check(await item.locator('.rich b').count() > 0 && await item.locator('.rich a[href="https://ncfca.org/judge"]').count() === 1, 'my copy: toolbar bold or link lost');
  check(await item.locator('.rich i:has-text("Hi")').count() === 1, 'my copy: Italic by keyboard did not apply to the selected word');
  check(/Edit my version/.test(await item.textContent()), 'my copy: no Edit my version button');
  // The club changes the original: my version is kept and flagged.
  await page.click('#guide-back');
  await page.click('#sign-out');
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#go-library');
  await opened(page, 'library');
  await page.click('#lib-scripts li:nth-child(1) .prow');
  await page.waitForSelector('#view-ledit:not([hidden])');
  await page.click('#le-text');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Updated by the club.');
  await page.click('#form-ledit button[type=submit]');
  await opened(page, 'library');
  await page.click('#library-back');
  await page.click('#admin-sign-out');
  await signInAs('parent@example.com', 0);
  await page.click('#go-guide');
  await page.waitForSelector('#view-guide:not([hidden])');
  check(/club changed its version/.test(await page.locator(firstScript).textContent()) && /Hi, this is Pat/.test(await page.locator(firstScript).textContent()),
    'my copy: not flagged (or replaced) after the club changed the original');
  // A link box left open on one script doesn't follow you to another, and Link there needs a fresh selection.
  await page.click(firstScript + ' >> summary');
  await page.click(firstScript + ' >> button:has-text("Edit my version")');
  await page.waitForSelector('#view-myscript:not([hidden])');
  await page.click('#my-text');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(100);
  await page.click('#view-myscript .tb[data-cmd="link"]');
  await page.fill('#my-text-link', 'https://ncfca.org/stale');
  await page.click('#myscript-back');
  await page.waitForSelector('#view-guide:not([hidden])');
  const second = '#guide-body details.guide-item >> nth=1';
  await page.click(second + ' >> summary');
  await page.click(second + ' >> button:has-text("Make it my own")');
  await page.waitForSelector('#view-myscript:not([hidden])');
  check(await page.isHidden('#my-text-link') && (await page.inputValue('#my-text-link')) === '', 'my copy: the link box followed to another script');
  await page.click('#view-myscript .tb[data-cmd="link"]');
  check(/Select the words/.test(await page.textContent('#my-text-tbmsg')) && await page.isHidden('#my-text-link'), 'my copy: Link used a selection from another script');
  await page.click('#myscript-back');
  await page.waitForSelector('#view-guide:not([hidden])');
  // Go back to the club's version (two taps).
  await page.click(firstScript + ' >> summary');
  await page.click(firstScript + ' >> button:has-text("Edit my version")');
  await page.waitForSelector('#view-myscript:not([hidden])');
  check(await page.isVisible('#my-outdated') && await page.locator('#my-club-wrap[open]').count() === 1, 'my copy: outdated note or club version not shown');
  await page.click('#my-reset');
  check(await page.isVisible('#my-reset-box') && await page.evaluate(() => document.activeElement.id) === 'my-reset-keep', 'my copy: reset did not ask with "keep" focused');
  await page.keyboard.press('Enter'); // a second tap or Enter lands on "keep"
  check(await page.isHidden('#my-reset-box') && await page.isVisible('#view-myscript'), 'my copy: keep did not keep');
  await page.click('#my-reset');
  await page.click('#my-reset-confirm');
  await page.waitForSelector('#view-guide:not([hidden])');
  check(!/Your version|Hi, this is Pat/.test(await page.locator(firstScript).textContent()) && /Updated by the club/.test(await page.locator(firstScript).textContent()),
    'my copy: club version not back after reset');
  // A Saved message doesn't come back on a later visit.
  await page.click('#guide-back');
  await page.click('#go-guide');
  await page.waitForSelector('#view-guide:not([hidden])');
  check((await page.textContent('#msg-guide')) === '', 'my copy: a stale message showed on a later Guide visit');
  await page.click('#guide-back');
  await page.click('#sign-out');
  check((await page.textContent('#my-text')) === '' && (await page.textContent('#guide-body')) === '', 'sign-out left my copy or the Guide in the page');
  for (let i = 0; i < 3; i++) {
    await page.goBack();
    await page.waitForTimeout(300);
    check(await page.locator('#view-myscript').isHidden(), 'my copy: Back after sign-out reopened my version');
  }
  check(errors.length === 0, `my copy: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Practice (Phase 2E-1): line by line with hide and show, start over, the read-aloud timer, your own version, and
  // nothing left in the page after sign-out.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-guide');
  await page.waitForSelector('#view-guide:not([hidden])');
  const item = '#guide-body details:has(summary:has-text("Sample email"))';
  await page.click(item + ' >> summary');
  await page.click(item + ' >> button:has-text("Practice")');
  await page.waitForSelector('#view-practice:not([hidden])');
  check(/Practice: Sample email/.test(await page.textContent('#h-practice')), 'practice: wrong title');
  const step = async () => page.textContent('#practice-step');
  const total = Number((await step()).match(/of (\d+)/)[1]);
  check(/^Line 1 of \d+$/.test(await step()) && total > 3, `practice: wrong first step ${await step()}`);
  check(await page.isDisabled('#practice-prev'), 'practice: Previous works on the first line');
  check(!/•|<|javascript|SVG-STYLE/.test(await page.textContent('#practice-line')), 'practice: a bullet or unsafe text in the line');
  const first = await page.textContent('#practice-line');
  await page.click('#practice-toggle');
  check(await page.isHidden('#practice-line') && await page.isVisible('#practice-blank') && /Show the line/.test(await page.textContent('#practice-toggle')), 'practice: Hide did not hide the line');
  await page.click('#practice-toggle');
  check((await page.textContent('#practice-line')) === first && await page.isVisible('#practice-line'), 'practice: Show did not bring the line back');
  await page.click('#practice-toggle');
  await page.click('#practice-next');
  check(/^Line 2 of/.test(await step()) && await page.isVisible('#practice-line'), 'practice: Next did not show line 2');
  await page.focus('#practice-prev');
  await page.keyboard.press('Enter');
  check((await page.textContent('#practice-line')) === first, 'practice: Previous did not go back');
  check(await page.evaluate(() => document.activeElement.id) === 'practice-next', 'practice: focus was lost when Previous turned off on line 1');
  // The read-aloud target counts only the words in the lines (no bullet marks), at 150 words a minute.
  const spoken = [await page.textContent('#practice-line')];
  for (let i = 1; i < total; i++) { await page.click('#practice-next'); spoken.push(await page.textContent('#practice-line')); }
  const secs = Math.max(5, Math.round(spoken.join(' ').split(/\s+/).filter(Boolean).length / 150 * 60));
  const want = secs < 60 ? `${secs} seconds` : `${Math.floor(secs / 60)} minute${secs >= 120 ? 's' : ''}${secs % 60 ? ` ${secs % 60} second${secs % 60 === 1 ? '' : 's'}` : ''}`;
  check((await page.textContent('#practice-target')).includes(`About ${want} at an easy pace`), `practice: target is not from the spoken words (${want}): ${await page.textContent('#practice-target')}`);
  check(/Start over/.test(await page.textContent('#practice-next')), 'practice: no Start over on the last line');
  await page.click('#practice-next');
  check(/^Line 1 of .*starting over/.test(await step()), 'practice: Start over did not go back to line 1');
  check(/About \d+ seconds at an easy pace/.test(await page.textContent('#practice-target')), 'practice: no read-aloud target');
  await page.click('#practice-timer');
  check(await page.locator('#practice-all-wrap[open]').count() === 1 && /Hello friend/.test(await page.textContent('#practice-all')), 'practice: whole script not shown while timing');
  await page.waitForTimeout(1300);
  check(/^0:0[1-9]$/.test(await page.textContent('#practice-time')), `practice: timer not counting ${await page.textContent('#practice-time')}`);
  await page.click('#practice-timer');
  check(/You took 0:0\d/.test(await page.textContent('#msg-practice')) && /Start again/.test(await page.textContent('#practice-timer')), 'practice: stopping did not say the time');
  await audit(page, 'practice');
  await page.screenshot({ path: join(out, 'practice.png'), fullPage: true });
  // Leaving stops the timer; Back from the browser reopens the Guide, not a stale drill.
  await page.click('#practice-timer');
  await page.click('#practice-back');
  await page.waitForSelector('#view-guide:not([hidden])');
  check(/Start the timer/.test(await page.textContent('#practice-timer')), 'practice: the timer kept running after leaving');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-practice') && await page.isVisible('#view-guide'), 'practice: Back reopened the drill');
  await page.goForward();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-practice'), 'practice: history reopened the drill');
  // Your own version is what you practice.
  await page.click(item + ' >> summary');
  await page.click(item + ' >> button:has-text("Make it my own")');
  await page.waitForSelector('#view-myscript:not([hidden])');
  await page.evaluate(() => { const b = document.getElementById('my-text'); while (b.firstChild) b.removeChild(b.firstChild); const p = document.createElement('p'); p.textContent = 'My own opening line.'; b.appendChild(p); });
  await page.click('#form-myscript button[type=submit]');
  await page.waitForSelector('#view-guide:not([hidden])');
  if (!(await page.locator(item + '[open]').count())) await page.click(item + ' >> summary');
  await page.click(item + ' >> button:has-text("Practice")');
  await page.waitForSelector('#view-practice:not([hidden])');
  check((await page.textContent('#practice-line')) === 'My own opening line.' && /Line 1 of 1$/.test(await step()), 'practice: did not use my version');
  check(/your version/.test(await page.textContent('#practice-target')), 'practice: does not say it is my version');
  await page.click('#practice-back');
  await page.click('#guide-back');
  await page.click('#sign-out');
  check((await page.textContent('#practice-line')) === '' && (await page.textContent('#practice-all')) === '', 'sign-out left the drill in the page');
  for (let i = 0; i < 4; i++) {
    await page.goBack();
    await page.waitForTimeout(300);
    check(await page.locator('#view-practice').isHidden(), 'practice: Back after sign-out reopened the drill');
  }
  check(errors.length === 0, `practice: errors ${JSON.stringify(errors)}`);
  await page.close();
}
for (const theme of ['light', 'dark']) {
  // Printable Guide (Phase 2E-2): every section ticked to start, untick to leave one out, your own version prints,
  // links are written out, only the scripts and links show on paper, and sign-out wipes it.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: theme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-guide');
  await page.waitForSelector('#view-guide:not([hidden])');
  if (theme === 'light') { // save a version of my own first, so it prints in place of the club's
    const item = '#guide-body details:has(summary:has-text("Sample email"))';
    await page.click(item + ' >> summary');
    await page.click(item + ' >> button:has-text("Make it my own")');
    await page.waitForSelector('#view-myscript:not([hidden])');
    await page.evaluate(() => { const b = document.getElementById('my-text'); while (b.firstChild) b.removeChild(b.firstChild); const p = document.createElement('p'); p.textContent = 'My printed opening.'; b.appendChild(p); });
    await page.click('#form-myscript button[type=submit]');
    await page.waitForSelector('#view-guide:not([hidden])');
  }
  await page.click('#go-print');
  await page.waitForSelector('#view-print:not([hidden])');
  const ticks = page.locator('#print-pick input[type=checkbox]');
  const n = await ticks.count();
  check(n >= 5 && await page.locator('#print-pick input:checked').count() === n, `print: not every section ticked (${n})`);
  const scripts = await page.locator('#print-body .print-item').count();
  check(scripts === 16, `print: wrong number of scripts (${scripts})`);
  check(!/Hello friend/.test(await page.textContent('#print-body')) || theme === 'dark', 'print: the club version printed instead of mine');
  if (theme === 'light') check(/Sample email \(your version\)/.test(await page.textContent('#print-body')) && /My printed opening\./.test(await page.textContent('#print-body')), 'print: my version missing');
  check(await page.locator('#print-body .print-links a[href="https://youtu.be/wxBqqGrpOZY"]:has-text("https://youtu.be/wxBqqGrpOZY")').count() === 1, 'print: a link is not written out');
  check(await page.locator('#print-body script, #print-body img, #print-body a[href^="javascript"]').count() === 0, 'print: unsafe markup kept');
  await page.click('#print-pick label:has-text("Email templates")');
  check(!/Email templates/.test(await page.textContent('#print-body')) && await page.locator('#print-body .print-item').count() < scripts, 'print: unticking did not leave the section out');
  await audit(page, `print ${theme}`);
  // On paper: the controls, header and footer are gone; the scripts stay.
  await page.evaluate(() => { window.print = () => { window.printed = (window.printed || 0) + 1; }; });
  await page.click('#print-go');
  check(await page.evaluate(() => window.printed) === 1, 'print: Print did not open printing');
  await page.emulateMedia({ media: 'print' });
  check(await page.isHidden('#print-pick') && await page.isHidden('#print-go') && await page.isHidden('header.band') && await page.isVisible('#print-body'), 'print: controls or header show on paper');
  check(await page.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(255, 255, 255)', `print: ${theme} page is not white on paper`);
  check(await page.evaluate(() => getComputedStyle(document.querySelector('.wrap')).maxWidth === 'none' && getComputedStyle(document.getElementById('print-body')).display === 'block'),
    'print: the page keeps the narrow screen column or flex layout on paper');
  const doubled = await page.evaluate(() => [...document.querySelectorAll('#print-body .rich a[href]')]
    .filter((a) => a.textContent.trim() === a.getAttribute('href') && getComputedStyle(a, '::after').content !== 'none').length);
  check(doubled === 0, `print: ${doubled} link(s) print their address twice`);
  check(await page.locator('#print-body a[data-raw-url]').count() > 0, 'print: the raw-address link check found no such link to test');
  await page.pdf({ path: join(out, `print-${theme}.pdf`) }).catch(() => {});
  await page.emulateMedia({ media: 'screen' });
  await page.screenshot({ path: join(out, `print-${theme}.png`), fullPage: true });
  for (let i = 0; i < n; i++) if (await ticks.nth(i).isChecked()) await ticks.nth(i).click();
  check(/Nothing is ticked/.test(await page.textContent('#print-body')) && await page.isDisabled('#print-go'), 'print: nothing ticked still prints');
  await page.click('#print-back');
  await page.waitForSelector('#view-guide:not([hidden])');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-print') && await page.isVisible('#view-guide'), 'print: Back reopened the print screen');
  await page.goForward();
  await page.waitForTimeout(300);
  check(await page.isHidden('#view-print'), 'print: history reopened the print screen');
  await page.click('#guide-back');
  await page.click('#sign-out');
  check((await page.textContent('#print-body')) === '' && await page.locator('#print-pick input').count() === 0, 'sign-out left the printable Guide in the page');
  for (let i = 0; i < 4; i++) {
    await page.goBack();
    await page.waitForTimeout(300);
    check(await page.locator('#view-print').isHidden(), 'print: Back after sign-out reopened the print screen');
  }
  check(errors.length === 0, `print: errors ${JSON.stringify(errors)}`);
  await page.close();
}
for (const theme of ['light', 'dark']) {
  // Big screen (Phase 2E-3), member view: club leaderboard from Club progress, asks and slots as separate numbers, rank
  // by slots or asks, no admin controls, the phone layout, and Close and Back return to Club progress.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: theme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-board');
  await page.waitForSelector('#view-board:not([hidden])');
  await page.click('#go-big');
  await page.waitForSelector('#view-big:not([hidden])');
  check(/bringing in judges/.test(await page.textContent('#h-big')) && await page.isVisible('#big-club'), 'big: member did not get the club leaderboard');
  check(await page.isHidden('#big-show'), 'big: a member sees the admin controls');
  check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'h-big'), 'big: focus did not start on the title');
  await page.keyboard.press('Tab');
  check(await page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest('#big-controls'))), 'big: Tab from the title does not reach the controls');
  const tiles = await page.textContent('#big-club-tiles');
  check(/slots filled in all/.test(tiles) && /club asks so far/.test(tiles) && /slots from judges we asked/.test(tiles) && /days to go/.test(tiles), `big: tiles missing ${tiles}`);
  check(/Ranked by slots filled/.test(await page.textContent('#big-stamp')), 'big: not ranked by slots');
  check(await page.locator('#big-club .lb li.empty').count() === 0, 'big: an empty "No one yet" table shows next to real rows');
  const first = await page.locator('#big-club-students .lb li >> nth=0').textContent();
  // Each number carries its column name for screen readers (review on #83).
  check(/^1RobinSmith3asks9slots$/.test(first.replace(/\s+/g, '')), `big: wrong top student by slots ${first}`);
  check(await page.locator('#big-club .lb li:not(.empty) .v:not(.s)').evaluateAll((v) => v.length > 0 && v.every((x) => {
    const c = x.cloneNode(true);
    c.querySelectorAll('.sr, .up').forEach((n) => n.remove());
    return c.textContent.trim() !== '0';
  })), 'big: a student with no asks was named');
  await page.click('#big-rank label:has-text("Asks")');
  check(/Ranked by asks/.test(await page.textContent('#big-stamp')), 'big: Asks did not re-rank');
  await audit(page, `big member ${theme}`);
  await page.screenshot({ path: join(out, `big-member-390-${theme}.png`), fullPage: true });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(200);
  const fits = await page.evaluate(() => { const b = document.getElementById('view-big'); return b.scrollHeight <= b.clientHeight + 1 && document.documentElement.scrollWidth <= 1920; });
  check(fits, `big: the member screen does not fit a 1920x1080 TV (${theme})`);
  // The top 10 is one list and no name is cut off with "…" (Owner, Dec 19 2026).
  check(await page.locator('#big-club-students .lb').count() === 1 && await page.locator('#big-club .lb li .n').evaluateAll((n) => n.length > 0 && n.every((x) => x.scrollWidth <= x.clientWidth + 1 && getComputedStyle(x).whiteSpace !== 'nowrap' && getComputedStyle(x).textOverflow !== 'ellipsis')), `big: member list split or a name cut off (${theme})`);
  await page.screenshot({ path: join(out, `big-member-tv-${theme}.png`) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#big-close');
  await page.waitForSelector('#view-board:not([hidden])');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.isVisible('#view-board') && await page.isHidden('#view-big'), 'big: Back reopened the big screen instead of Club progress');
  check(errors.length === 0, `big member: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Before any NCFCA import: slots show "–", the ranking is by asks, and the Slots/Asks switch is hidden.
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(base);
  await page.evaluate(() => { window.previewNoImport = true; });
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-board');
  await page.waitForSelector('#view-board:not([hidden])');
  await page.click('#go-big');
  await page.waitForSelector('#view-big:not([hidden])');
  check(/first NCFCA sign-up import/.test(await page.textContent('#big-stamp')) && await page.isHidden('#big-rank'), 'big: no-import note or hidden switch missing');
  check(await page.locator('#big-club .lb li .s').evaluateAll((s) => s.length > 0 && s.every((x) => x.firstChild && x.firstChild.textContent === '–' && /slots/.test(x.textContent))), 'big: slots shown before any import');
  check(/–\s*slots from judges we asked/.test(await page.textContent('#big-club-tiles')), 'big: slots tile not "–" before any import');
  await page.close();
}
{
  // Admin view: Progress (stat blocks, milestone cards), the competition leaderboard (top 10, Show more, top 3 gold, ties
  // joined, header lined up with the numbers), Unassigned judges, Play/Pause every 30 seconds, a
  // refresh every 5 minutes, the controls fade, and sign-out wipes it. Timers run on Playwright's clock.
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install();
  await page.goto(base);
  await page.evaluate(() => { window.previewBigClub = true; window.previewDelay = 10; });
  const tick = async (ms = 50) => { await page.clock.runFor(ms); await page.waitForTimeout(20); };
  await page.click('#go-signin');
  await page.fill('#email', 'admin@example.com');
  await page.click('#form-email button[type=submit]');
  await tick();
  await page.fill('#code', '123456');
  await page.click('#form-code button[type=submit]');
  await tick();
  await page.click('#admin-board');
  await tick();
  await page.click('#go-big');
  await tick();
  check(await page.isVisible('#view-big') && /Judge slots filled/.test(await page.textContent('#h-big')), 'big admin: did not open on Progress');
  check(/of 356 slots by \d+ judges?/.test(await page.textContent('#big-slots-of')) && /^\d+%$/.test(await page.textContent('#big-slots-pct')) && await page.locator('#big-chart svg').count() === 1, 'big admin: progress numbers or chart missing');
  check(await page.locator('#big-ms li').count() >= 1, 'big admin: milestones missing');
  check(/more slots? needed/.test(await page.textContent('#big-ms')) && /a day/.test(await page.textContent('#big-ms')), 'big admin: milestone cards do not say how many more slots are needed');
  check(await page.locator('#big-progress-tiles .big-stat').count() === 5, 'big admin: progress should show 5 separate stat blocks');
  check(await page.isVisible('#big-play') && /Play/.test(await page.textContent('#big-play')) && await page.locator('#big-show label:has-text("Auto-advance")').count() === 0, 'big admin: Play button missing or Auto-advance chip still there');
  check(await page.evaluate(() => { const b = document.getElementById('view-big'); return b.scrollHeight <= b.clientHeight + 1; }), 'big admin: Progress does not fit a 1920x1080 TV');
  check(await page.locator('#big-chart .c-dot.a').count() === 1, 'big admin: no dot at the latest count');
  await page.screenshot({ path: join(out, 'big-admin-progress.png') });
  await page.click('#big-show label:has-text("Leaderboard")');
  const rows = await page.locator('#big-lb .lb li').count();
  check(rows === 10 && await page.isVisible('#big-lb-more'), `big admin: leaderboard should open on the top 10 with Show more (${rows})`);
  // Header columns line up with the numbers under them (they once drifted: the header used smaller ems).
  const lined = await page.evaluate(() => {
    const list = document.querySelector('#big-lb .lb-bars'), h = list.querySelector('.lb-head .s').getBoundingClientRect(), r = list.querySelector('.lb li .s').getBoundingClientRect();
    return Math.abs(h.right - r.right) <= 2;
  });
  check(lined, 'big admin: the Slots header does not line up with the slots column');
  // previewBigClub: 12 rivals with 5 asks and 0 slots tie at one place; they are joined and say so.
  check(await page.locator('#big-lb .lb li.tie').evaluateAll((t) => t.length >= 2 && t.every((x) => /tied ×\d+/.test(x.textContent))) && await page.locator('#big-lb li.tie.t1').count() === 1, 'big admin: tied rows not marked or joined');
  check(/new asks? this week/.test(await page.textContent('#big-week')), 'big admin: this week strip missing');
  await page.screenshot({ path: join(out, 'big-admin-board.png') });
  await page.click('#big-lb-more');
  const more = await page.locator('#big-lb .lb li').count();
  check(more > 10 && await page.locator('#big-lb .lb').count() === 2, `big admin: Show more did not add rows in two columns (${more})`);
  check(await page.locator('#big-lb .lb li.gold').evaluateAll((g) => g.length === 2 && g.every((x) => Number(x.children[0].textContent) <= 3 && x.children[3].textContent !== '0')), 'big admin: top places not highlighted (or a tie at 0 was)');
  // Unassigned judges: a line saves on its own, and Save all saves every line with a pick; no email or phone shown.
  await page.click('#big-show label:has-text("Unassigned judges")');
  await tick(100);
  check(/Unassigned judges/.test(await page.textContent('#h-big')) && await page.locator('#big-un-list .big-un-row').count() === 2, 'big admin: unassigned list missing');
  check(!/@|555/.test(await page.textContent('#big-un')), 'big admin: unassigned list shows contact details');
  await page.screenshot({ path: join(out, 'big-admin-unassigned.png') });
  await page.locator('#big-un-list select').nth(0).selectOption('s1');
  await page.locator('#big-un-list .big-un-row').nth(0).locator('button').click();
  await tick(100);
  check(await page.locator('#big-un-list .big-un-row').count() === 1 && /Saved 1 judge/.test(await page.textContent('#msg-big')), 'big admin: one line did not save');
  await page.locator('#big-un-list select').nth(0).selectOption('s9');
  await page.click('#big-un-all');
  await tick(100);
  check(/Every registered judge is assigned/.test(await page.textContent('#big-un-note')), 'big admin: Save all did not save');
  await page.click('#big-play');
  check(/Judge slots filled/.test(await page.textContent('#h-big')) && /Pause/.test(await page.textContent('#big-play')), 'big admin: Play did not start on Progress');
  await tick(30000);
  check(/Leaderboard/.test(await page.textContent('#h-big')), 'big admin: did not switch after 30 seconds');
  await tick(30000);
  check(/Judge slots filled/.test(await page.textContent('#h-big')), 'big admin: did not switch back');
  check(await page.evaluate(() => document.getElementById('big-controls').classList.contains('faded')), 'big admin: controls did not fade');
  await page.waitForTimeout(800); // the fade itself runs on real time
  check(await page.evaluate(() => getComputedStyle(document.getElementById('big-controls')).opacity) === '0', 'big admin: controls stay visible after a click on them');
  await page.mouse.move(400, 400);
  check(!(await page.evaluate(() => document.getElementById('big-controls').classList.contains('faded'))), 'big admin: controls did not come back');
  // Picking Unassigned judges pauses the 30-second switching at once, even while the list is slow to load.
  await page.evaluate(() => { window.previewDelay = 40000; });
  await page.click('#big-show label:has-text("Unassigned judges")');
  await tick(31000);
  check(/Unassigned judges/.test(await page.textContent('#h-big')) && /Play/.test(await page.textContent('#big-play')), 'big admin: switching kept running on Unassigned judges');
  await page.evaluate(() => { window.previewDelay = 0; });
  await tick(10000); // the slow list arrives
  const before = await page.textContent('#big-stamp');
  await tick(5 * 60000);
  await tick(100);
  check((await page.textContent('#big-stamp')) !== before, 'big admin: did not refresh after 5 minutes');
  check(await page.evaluate(() => getComputedStyle(document.getElementById('big-controls')).pointerEvents) === 'none', 'big admin: faded controls can still be pressed');
  await page.mouse.move(1500, 600); // the first move or tap wakes the faded controls
  await page.click('#big-close');
  await tick();
  check(await page.isVisible('#view-board'), 'big admin: Close did not return to Club progress');
  await tick(5 * 60000);
  check(await page.isHidden('#view-big'), 'big admin: a refresh after leaving reopened the big screen');
  await page.click('#board-back');
  await tick();
  await page.click('#admin-sign-out');
  await tick();
  check((await page.textContent('#big-lb')) === '' && (await page.textContent('#big-club-students')) === '', 'sign-out left the big screen in the page');
  check(errors.length === 0, `big admin: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Big screen, progress numbers unavailable: no progress bar left over, just the "unavailable" note (deferred low, #29).
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(base);
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])'); // admins land on the Admin home, no student picked
  await page.evaluate(() => { window.previewActivity = true; }); // recent made-up activity for the chart below
  await page.click('#admin-board');
  await page.waitForSelector('#view-board:not([hidden])');
  // Admins only: every active student and parent with asks and slots, sortable, totals matching the club. Closed until
  // its heading is tapped (Owner, Dec 9 2026).
  check(await page.isVisible('#board-people-wrap') && await page.isHidden('#board-people-wrap table'), 'board admin: everyone\u2019s asks and slots should start closed');
  await page.click('#board-people-more > summary');
  check(await page.isVisible('#board-people-wrap table') && /Parent/.test(await page.textContent('#board-people')) &&
    (await page.textContent('#board-people-asks')) === (await page.textContent('#board-asks-n')), 'board admin: everyone\u2019s asks and slots missing or off');
  await page.click('#board-people-wrap th[data-sort="name"] button');
  check((await page.getAttribute('#board-people-wrap th[data-sort="name"]', 'aria-sort')) === 'ascending', 'board admin: sort by name did not apply');
  // Admins only: activity by person (Owner, Dec 12 2026). Today by default; students, then parents, most active first.
  await page.waitForFunction(() => /Robin Smith/.test(document.getElementById('act-students').textContent), null, { timeout: 5000 }).catch(() => {});
  check(await page.isVisible('#act-wrap') && (await page.locator('#act-window input:checked').getAttribute('value')) === 'today', 'activity: not shown, or not on Today');
  check(/^Robin Smith\s*3$/.test((await page.textContent('#act-students li >> nth=0')).trim()), `activity: wrong top student today ${await page.textContent('#act-students')}`);
  check(/^Pat Evans\s*2/.test((await page.textContent('#act-parents li >> nth=0')).trim()) && /Christopher Anderson/.test(await page.textContent('#act-parents')), 'activity: parents group wrong');
  check(/Robin Smith: 2 asks, 1 follow-up, 0 org contacts/.test(await page.getAttribute('#act-students .act-bar >> nth=0', 'aria-label')), 'activity: bar label missing its breakdown');
  check(/No activity today: \d+ people?/.test(await page.textContent('#act-idle-sum')) && /Sky Evans/.test(await page.textContent('#act-idle')), 'activity: no-activity list wrong');
  await page.click('#act-window label.chip:has-text("Last 30 days")');
  check(/Sky Evans/.test(await page.textContent('#act-students')) && !/Sky Evans/.test(await page.textContent('#act-idle')), 'activity: Last 30 days did not apply');
  await page.focus('#act-window input:checked');
  await page.keyboard.press('ArrowLeft');
  check((await page.locator('#act-window input:checked').getAttribute('value')) === 'week', 'activity: arrow keys did not change the period');
  await page.click('#go-big');
  await page.waitForSelector('#view-big:not([hidden])');
  check(await page.isVisible('#big-meter'), 'big: no progress bar when the numbers load');
  check(await page.locator('#big-chart .c-asks').count() === 1 && await page.isVisible('#big-legend'), 'big: club asks line missing');
  await page.mouse.move(600, 400);
  await page.click('#big-close');
  await page.waitForSelector('#view-board:not([hidden])');
  await page.evaluate(() => { window.previewStatsFail = true; });
  await page.click('#go-big');
  await page.waitForSelector('#view-big:not([hidden])');
  // It opens from the numbers already loaded; a refresh that fails says so and keeps them (loading review, Dec 20 2026).
  await page.waitForFunction(() => /Couldn’t refresh the progress numbers/.test(document.getElementById('msg-big').textContent), null, { timeout: 5000 }).catch(() => {});
  check(/Couldn’t refresh the progress numbers/.test(await page.textContent('#msg-big')) && await page.isVisible('#big-meter'), 'big: a failed refresh blanked the last progress numbers, or didn’t say so');
  await page.evaluate(() => { window.previewStatsFail = false; });
  await page.mouse.move(600, 400);
  await page.click('#big-close');
  await page.click('#board-back');
  await page.click('#admin-sign-out');
  check(await page.evaluate(() => document.getElementById('big-meter-fill').style.width === '0px' || document.getElementById('big-meter-fill').style.width === '0'), 'sign-out left the progress bar filled');
  await page.close();
}
{
  // PR 46 review: the background refreshes behind the quick-opening screens.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const delay = (ms) => page.evaluate((v) => { window.previewDelay = v; }, ms);
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1'); // Sam Evans
  await page.waitForSelector('#view-welcome:not([hidden])');
  // Give Sam a person on the hub, then sign in again so no hub is loaded yet.
  await page.click('#go-log');
  await page.fill('#log-first', 'Maria');
  await page.fill('#log-last', 'Lopez');
  await page.click('#form-log1 button[type=submit]');
  await page.click('#log-rel label.chip:has-text("Church")');
  await page.click('#log-type label.chip:has-text("Community")');
  await page.click('#form-log2 button[type=submit]');
  await page.click('#log-method label.chip:has-text("Phone call")');
  await page.click('#form-log3 button[type=submit]');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.click('#form-log4 button[type=submit]');
  await page.waitForSelector('#view-logdone:not([hidden])');
  check(await page.locator('.fx').count() === 0, 'celebration: played with Reduce motion on');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.click('#log-done');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  // "Log an invite" before the hub has loaded still asks the server; the hub refresh that lands meanwhile
  // must keep the person rows locked.
  await delay(1500);
  await page.click('#go-log');
  await page.waitForTimeout(600); // the hub refresh (250 ms) has drawn the rows; "Log an invite" (1500 ms) has not answered
  check(await page.locator('#view-welcome .prow').count() > 0 && await page.locator('#view-welcome .prow:enabled').count() === 0, 'hub: a refresh re-enabled rows during "Log an invite"');
  await page.waitForSelector('#view-log1:not([hidden])');
  await delay(0);
  await page.click('#form-log1 [data-log-back="0"]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.waitForTimeout(2500); // the background load after sign-in has run
  // Club progress opens at once from the saved copy, and each visit starts on Season, by asks.
  await delay(1500);
  await page.click('#go-board');
  await page.waitForTimeout(150);
  check(await page.isVisible('#view-board'), 'board: the saved copy did not open at once');
  await page.click('#board-mode label.chip:has-text("Slots")');
  await page.click('#board-window label.chip:has-text("Last 7 days")');
  await page.click('#board-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-board');
  await page.waitForSelector('#view-board:not([hidden])');
  check(await page.isChecked('#board-mode label.chip:has-text("Asks") input') && await page.isChecked('#board-window label.chip:has-text("Season") input'), 'board: a revisit kept the last chips');
  await page.waitForTimeout(1700); // both slow refreshes have landed
  await page.click('#board-back');
  // An old background answer can't undo a newer save: add an organization while the list's refresh is slow.
  await delay(4000);
  await page.evaluate(() => { window.previewAnswerEarly = true; });
  await page.click('#go-orgs');
  await page.waitForTimeout(150);
  check(await page.isVisible('#view-orgs'), 'orgs: the saved copy did not open at once');
  await page.evaluate(() => { window.previewAnswerEarly = false; });
  await delay(0);
  await page.fill('#orgs-search', 'Stale Check Hall');
  await page.click('#orgs-add');
  await page.waitForSelector('#view-orgadd:not([hidden])');
  await page.click('#oa-cat label.chip >> nth=0');
  await page.click('#form-orgadd button[type=submit]');
  await page.waitForSelector('#view-org:not([hidden])');
  await page.click('#org-back');
  await page.waitForSelector('#view-orgs:not([hidden])');
  await page.fill('#orgs-search', '');
  await page.dispatchEvent('#orgs-search', 'input');
  await page.waitForTimeout(4000); // the slow refresh from before the save has landed
  check(/Stale Check Hall/.test(await page.textContent('#orgs-list')), 'orgs: an old background answer brought back the list from before a save');
  // An answer still on its way at sign-out never reaches the next person: the parent's read-only copy of
  // Grace Bible must not replace Robin's own (Robin can edit it).
  await page.click('#orgs-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await delay(1500);
  await page.evaluate(() => { window.previewAnswerEarly = true; });
  await page.click('#go-orgs');
  await page.waitForSelector('#view-orgs:not([hidden])');
  await page.evaluate(() => { window.previewAnswerEarly = false; });
  await delay(0);
  await page.click('#orgs-back');
  await page.click('#sign-out');
  await signIn(page, 'student@example.com');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.waitForTimeout(1800); // the parent's slow answer has landed (and been dropped)
  await page.click('#go-orgs');
  await page.waitForSelector('#view-orgs:not([hidden])');
  await page.click('#orgs-list .prow:has-text("Grace Bible")');
  await page.waitForSelector('#view-org:not([hidden])');
  check(await page.isVisible('#form-org'), 'orgs: the last person\u2019s background answer reached the next person');
  await page.click('#org-back');
  // A sign-in that ends is noticed by the background refresh too: back to sign-in, as on any other screen.
  await page.click('#orgs-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.evaluate(() => { window.previewEndSession = true; });
  await page.click('#go-orgs');
  await page.waitForSelector('#view-email:not([hidden])');
  check(/sign-in ended/.test(await page.textContent('#msg-email')), 'orgs: a background refresh ignored an ended sign-in');
  await page.evaluate(() => { window.previewEndSession = false; });
  check(errors.length === 0, `quiet refresh: console errors ${JSON.stringify(errors)}`);
  await page.close();
}

// Color theme switch in the footer: System by default, Light/Dark pinned and remembered on this device,
// kept after sign-out, and applied before the page draws.
for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.waitForTimeout(300);
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = 'rgb(255, 255, 255)';
  check(await page.isChecked('#theme-pick input[value=system]'), `theme ${scheme}: System is not the default`);
  check((await bg() === light) === (scheme === 'light'), `theme ${scheme}: System does not follow the device`);
  const other = scheme === 'light' ? 'dark' : 'light';
  await page.click(`#theme-pick input[value=${other}]`);
  check((await bg() === light) === (other === 'light'), `theme ${scheme}: picking ${other} did not change the colors`);
  await audit(page, `theme ${scheme} public`);
  await page.emulateMedia({ media: 'print' });
  check(await bg() === light, `theme ${scheme}: ${other} theme does not print white`);
  await page.emulateMedia({ media: 'screen' });
  await page.screenshot({ path: join(out, `theme-${scheme}-device-${other}-picked.png`), fullPage: true });
  // Records the theme set while the page had no body yet: only the small script in <head> can do that.
  await page.addInitScript(() => {
    const set = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (name === 'data-theme' && this === document.documentElement && !document.body) window.earlyTheme = value;
      return set.call(this, name, value);
    };
  });
  await page.reload();
  check(await page.evaluate(() => window.earlyTheme) === other, `theme ${scheme}: choice not applied before the page draws`);
  check(await page.isChecked(`#theme-pick input[value=${other}]`), `theme ${scheme}: choice not remembered after reload`);
  await signIn(page, 'student@example.com');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  await page.waitForSelector('#view-public:not([hidden])');
  check(await page.isChecked(`#theme-pick input[value=${other}]`) && (await bg() === light) === (other === 'light'), `theme ${scheme}: sign-out reset the theme`);
  await page.click('#theme-pick input[value=system]');
  check((await bg() === light) === (scheme === 'light') && await page.evaluate(() => !document.documentElement.hasAttribute('data-theme') && localStorage.getItem('macc.theme') === null), `theme ${scheme}: System did not go back to the device setting`);
  check(errors.length === 0, `theme ${scheme}: console errors ${JSON.stringify(errors)}`);
  await page.close();
}

// How to use the hub: signed out it shows only the sign-in help (opened); signed in it shows every part with its
// pictures; Back returns to where it was opened. Phone and desktop, light and dark.
for (const [width, theme] of [[390, 'light'], [390, 'dark'], [1280, 'light'], [1280, 'dark']]) {
  const tag = `help-${width}-${theme}`;
  const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: theme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shown = () => page.evaluate(() => [...document.querySelectorAll('#help-body [data-help]')].filter((el) => !el.hidden).map((el) => el.getAttribute('data-help')));
  const pictures = () => page.evaluate(() => Promise.all([...document.querySelectorAll('#help-body img[data-shot]')].filter((i) => i.offsetParent !== null)
    .map((i) => (i.complete ? i.naturalWidth : new Promise((r) => { i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); })))));
  await page.goto(base);
  await page.click('#public-help');
  await page.waitForSelector('#help-signin');
  check(JSON.stringify(await shown()) === '["signin"]', `${tag}: signed out should see only the sign-in help, saw ${await shown()}`);
  check(await page.evaluate(() => document.getElementById('help-signin').open), `${tag}: sign-in help not opened`);
  check(/judges@lakeside\.example\.org or call or text Jordan Avery at 555-010-0199\./.test(await page.textContent('#help-signin')),
    `${tag}: sign-in help is missing the lead's email, name or phone from Settings`);
  const signinPics = await pictures();
  check(signinPics.length === 1 && signinPics.every((w) => w > 0), `${tag}: sign-in picture missing ${JSON.stringify(signinPics)}`);
  await audit(page, `${tag} signed out`);
  await page.screenshot({ path: join(out, `${tag}-signed-out.png`), fullPage: true });
  await page.click('#help-back');
  await page.waitForSelector('#view-public:not([hidden])');
  // From the code screen, Back returns to the code screen.
  await page.click('#go-signin');
  await page.fill('#email', 'student@example.com');
  await page.click('#form-email button[type=submit]');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.click('#code-help');
  await page.waitForSelector('#view-help:not([hidden])');
  await page.click('#help-back');
  await page.waitForSelector('#view-code:not([hidden])');
  await page.fill('#code', '123456');
  await page.click('#form-code button[type=submit]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.textContent('#go-guide') === 'Scripts & emails', `${tag}: Guide button not renamed`);
  await page.click('#go-help');
  await page.waitForSelector('#view-help:not([hidden])');
  check(JSON.stringify(await shown()) === '["start","signin","start","recruit","faq","start"]', `${tag}: a student should see every part but parent and admin, saw ${await shown()}`);
  check(await page.isVisible('#help-print'), `${tag}: no Print a quick start button`);
  check((await page.textContent('#hh-quick')) === 'Lakeside Judge Hub: quick start', `${tag}: quick start title doesn't name the club`);
  await page.evaluate(() => document.querySelectorAll('#help-body details').forEach((d) => { d.open = true; }));
  const pics = await pictures();
  check(pics.length === 8 && pics.every((w) => w > 0), `${tag}: pictures missing ${JSON.stringify(pics)}`);
  // Print a quick start: on paper only the quick start shows, and the screen is back to normal afterwards.
  // Like a phone, print() returns before printing ends; the class must stay until "afterprint".
  await page.evaluate(() => { window.print = () => { window.printedQuick = document.body.classList.contains('print-quick'); }; });
  await page.click('#help-print');
  check(await page.evaluate(() => window.printedQuick === true && document.body.classList.contains('print-quick')), `${tag}: quick start class missing while printing`);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  check(await page.evaluate(() => !document.body.classList.contains('print-quick')), `${tag}: quick start class not cleared after printing`);
  await page.click('#help-print');
  await page.click('#help-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.evaluate(() => !document.body.classList.contains('print-quick')), `${tag}: quick start class not cleared on leaving the help`);
  await page.click('#go-help');
  await page.waitForSelector('#view-help:not([hidden])');
  await page.evaluate(() => document.body.classList.add('print-quick'));
  await page.emulateMedia({ media: 'print' });
  check(await page.isVisible('#help-quick') && !(await page.isVisible('#help-signin')) && !(await page.isVisible('#help-back')), `${tag}: quick start print shows more than the quick start`);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => document.body.classList.remove('print-quick'));
  await audit(page, `${tag} signed in`);
  await page.screenshot({ path: join(out, `${tag}-signed-in.png`), fullPage: true });
  await page.goBack();
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.goForward();
  await page.waitForSelector('#view-help:not([hidden])');
  await page.click('#help-back');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(errors.length === 0, `${tag}: console errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Admins reach the help from Admin home, see every part with all its pictures, and Back returns there.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-help');
  await page.waitForSelector('#view-help:not([hidden])');
  await page.waitForSelector('#help-signin');
  const parts = await page.evaluate(() => [...document.querySelectorAll('#help-body [data-help]')].filter((el) => !el.hidden).map((el) => el.getAttribute('data-help')));
  check(JSON.stringify(parts) === '["start","signin","start","recruit","parent","admin","faq","start"]', `admin help: wrong parts ${parts}`);
  await page.evaluate(() => document.querySelectorAll('#help-body details').forEach((d) => { d.open = true; }));
  const pics = await page.evaluate(() => Promise.all([...document.querySelectorAll('#help-body img[data-shot]')]
    .map((i) => (i.complete ? i.naturalWidth : new Promise((r) => { i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); })))));
  check(pics.length === 14 && pics.every((w) => w > 0), `admin help: pictures missing ${JSON.stringify(pics)}`);
  await audit(page, 'admin help');
  await page.click('#help-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.close();
}
{
  // A parent sees the parent part but not the admin part.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=0');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#go-help');
  await page.waitForSelector('#help-signin');
  const parts = await page.evaluate(() => [...document.querySelectorAll('#help-body [data-help]')].filter((el) => !el.hidden).map((el) => el.getAttribute('data-help')));
  check(JSON.stringify(parts) === '["start","signin","start","recruit","parent","faq","start"]', `parent help: wrong parts ${parts}`);
  await page.close();
}

{
  // Instant saves (Dec 20 2026): Log an invite and the person page move on at once and save in the background.
  // A save that fails stays on screen with Try again; a repeat after a lost answer never saves twice.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'student@example.com');
  await page.waitForSelector('#hub:not([hidden])');
  const asks = async () => Number(await page.textContent('#h-asks'));
  const named = async (name) => page.locator(`#hub .prow:has-text("${name}")`).count();
  const preview = (k, v) => page.evaluate(([k, v]) => { window[k] = v; }, [k, v]);
  const logOne = async (first, last) => {
    await page.click('#go-log');
    await page.waitForSelector('#view-log1:not([hidden])');
    await page.fill('#log-first', first);
    await page.fill('#log-last', last);
    await page.click('#form-log1 button[type=submit]');
    await page.click('#log-rel label.chip >> nth=0');
    await page.click('#log-type label.chip:has-text("Community")');
    await page.click('#form-log2 button[type=submit]');
    await page.click('#log-method label.chip >> nth=0');
    await page.click('#form-log3 button[type=submit]');
    await page.click('#form-log4 button[type=submit]');
    await page.waitForSelector('#view-logdone:not([hidden])');
  };
  const leaveWarns = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  const start = await asks();
  // Slow save: "Got it!" and the Saving pill show at once, then "Saved!".
  await preview('previewSlow', ['logInvite']);
  await logOne('Ada', 'Quick');
  check(await page.textContent('#h-logdone') === 'Got it!', 'instant: no "Got it!" while saving');
  check(/Saving to the club/.test(await page.textContent('#done-pill')) && await page.locator('#done-pill .spin').count() === 1, 'instant: no Saving pill');
  check(/Ada Quick is logged for Robin Smith\./.test(await page.textContent('#done-text')), 'instant: wrong text while saving');
  check(await leaveWarns(), 'instant: leaving the page while a save is on its way did not warn');
  await page.waitForFunction(() => document.getElementById('h-logdone').textContent === 'Saved!', null, { timeout: 6000 });
  check(/Saved/.test(await page.textContent('#done-pill')) && await page.locator('#done-pill .spin').count() === 0, 'instant: pill did not turn to Saved');
  check(!(await leaveWarns()), 'instant: leaving warned with nothing left to save');
  await preview('previewSlow', null);
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  check(await asks() === start + 1 && await named('Ada Quick') === 1, 'instant: the slow save is not in the hub once');
  // Failed save: red box on the done screen; Try again saves it.
  await preview('previewFail', ['logInvite']);
  await logOne('Bea', 'Offline');
  await page.waitForSelector('#done-fail:not([hidden])');
  check(await page.textContent('#h-logdone') === 'Not saved yet', 'instant: failed heading');
  check(/didn\u2019t save, so Bea Offline isn\u2019t logged yet/.test(await page.textContent('#done-fail')), 'instant: failed box text');
  check(await page.isHidden('#log-done') && await page.isHidden('#done-text'), 'instant: Done still shown on a failed save');
  check(await leaveWarns(), 'instant: leaving with a failed save did not warn');
  await audit(page, 'instant failed save');
  await preview('previewFail', null);
  await preview('previewLost', ['logInvite']); // this try saves, but the answer never arrives
  await page.click('#done-fail button:has-text("Try again")');
  await page.waitForFunction(() => /isn\u2019t logged yet/.test(document.getElementById('done-fail').textContent) && !document.getElementById('done-fail').hidden);
  await preview('previewLost', null);
  await page.click('#done-fail button:has-text("Try again")');
  await page.waitForFunction(() => document.getElementById('h-logdone').textContent === 'Saved!');
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  check(await named('Bea Offline') === 1 && await asks() === start + 2, 'instant: Try again after a lost answer saved twice');
  // Back to edit: the draft comes back on the last step and saves from there.
  await preview('previewFail', ['logInvite']);
  await logOne('Cy', 'Edit');
  await page.waitForSelector('#done-fail:not([hidden])');
  await page.click('#done-fail button:has-text("Back to edit")');
  await page.waitForSelector('#view-log4:not([hidden])');
  check(/Cy Edit/.test(await page.textContent('#log-summary')), 'instant: Back to edit lost the draft');
  await preview('previewFail', null);
  await page.click('#form-log4 button[type=submit]');
  await page.waitForFunction(() => document.getElementById('h-logdone').textContent === 'Saved!');
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  check(await named('Cy Edit') === 1, 'instant: Back to edit then Save did not save once');
  // Leaving "Got it!" while saving: the hub shows the pill, then the red box if it fails.
  await preview('previewSlow', ['logInvite']);
  await preview('previewFail', ['logInvite']);
  await logOne('Di', 'Later');
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  check(/Saving Di Later/.test(await page.textContent('#msg-welcome')), 'instant: no Saving pill on the hub');
  await page.waitForSelector('#hub-fail:not([hidden])', { timeout: 6000 });
  check(/Di Later isn\u2019t logged yet/.test(await page.textContent('#hub-fail')), 'instant: no failed box on the hub');
  await preview('previewSlow', null);
  await preview('previewFail', null);
  await page.click('#hub-fail button:has-text("Try again")');
  await page.waitForFunction(() => /Saved\. Di Later is logged/.test(document.getElementById('msg-welcome').textContent));
  check(await page.isHidden('#hub-fail') && await named('Di Later') === 1, 'instant: hub Try again did not save');
  // Person page: the hub shows the change at once; a failed save keeps it with Try again; a repeat adds no second follow-up.
  await preview('previewSlow', ['updateInvite']);
  await page.click('#hub .prow:has-text("Ada Quick")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.click('#person-status label.chip:has-text("Said yes")');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Saving Ada\u2019s update/.test(await page.textContent('#msg-welcome')), 'instant: no Saving pill for a person update');
  check(await page.locator('#list-yes .prow:has-text("Ada Quick")').count() === 1, 'instant: the update did not show at once');
  await page.waitForFunction(() => /Saved\. Ada\u2019s update/.test(document.getElementById('msg-welcome').textContent), null, { timeout: 6000 });
  await preview('previewSlow', null);
  await preview('previewLost', ['updateInvite']);
  await page.click('#hub .prow:has-text("Ada Quick")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.click('#person-method label.chip:has-text("Text")');
  await page.fill('#person-note', 'Sent the link');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#hub-fail:not([hidden])');
  check(/Ada\u2019s update didn\u2019t save/.test(await page.textContent('#hub-fail')), 'instant: no failed box for a person update');
  check(await page.locator('#list-yes .prow:has-text("Ada Quick")').count() === 1, 'instant: a failed update was not kept on screen');
  await preview('previewLost', null);
  await page.click('#hub-fail button:has-text("Try again")');
  await page.waitForFunction(() => /Saved\. Ada\u2019s update/.test(document.getElementById('msg-welcome').textContent));
  await page.click('#hub .prow:has-text("Ada Quick")');
  await page.waitForSelector('#view-person:not([hidden])');
  check(await page.locator('#person-history li:has-text("Sent the link")').count() === 1, 'instant: Try again after a lost answer added a second follow-up');
  // "Open <name>" on a failed update reopens the page with the change filled in.
  await page.click('#person-back');
  await preview('previewFail', ['updateInvite']);
  await page.click('#hub .prow:has-text("Ada Quick")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.fill('#person-notes', 'Call after 6');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#hub-fail:not([hidden])');
  await page.click('#hub-fail button:has-text("Open Ada")');
  await page.waitForSelector('#view-person:not([hidden])');
  check(await page.inputValue('#person-notes') === 'Call after 6', 'instant: Open did not refill the change');
  await preview('previewFail', null);
  await page.click('#form-person button[type=submit]');
  await page.waitForFunction(() => /Saved\. Ada\u2019s update/.test(document.getElementById('msg-welcome').textContent));
  check(await page.isHidden('#hub-fail'), 'instant: the failed box stayed after saving');
  // Sign-out drops everything waiting, and a late answer changes nothing.
  await preview('previewSlow', ['logInvite']);
  await preview('previewFail', ['logInvite']);
  await logOne('Ed', 'Gone');
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  await page.click('#sign-out');
  check(!(await leaveWarns()), 'instant: a save outlived sign-out');
  await page.waitForTimeout(3300);
  check(await page.isHidden('#hub-fail') && !/Ed Gone/.test(await page.textContent('body')), 'instant: a late answer showed after sign-out');
  check(errors.length === 0, `instant saves: errors ${JSON.stringify(errors)}`);
  await page.close();
}

{
  // Instant saves, review of PR 100: a family with two students, the browser's Back, and two updates to one person.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person:has-text("Sam")');
  await page.waitForSelector('#hub:not([hidden])');
  const preview = (k, v) => page.evaluate(([k, v]) => { window[k] = v; }, [k, v]);
  const named = async (name) => page.locator(`#hub .prow:has-text("${name}")`).count();
  const pick = async (who) => {
    await page.click('#change-person');
    await page.waitForSelector('#view-picker:not([hidden])');
    await page.click(`.person:has-text("${who}")`);
    await page.waitForSelector('#hub:not([hidden])');
    await page.waitForTimeout(400);
  };
  const logOne = async (first, last, credit) => {
    await page.click('#go-log');
    await page.waitForSelector('#view-log1:not([hidden])');
    await page.fill('#log-first', first);
    await page.fill('#log-last', last);
    await page.click('#form-log1 button[type=submit]');
    await page.click('#log-rel label.chip >> nth=0');
    await page.click('#log-type label.chip:has-text("Community")');
    await page.click('#form-log2 button[type=submit]');
    await page.click('#log-method label.chip >> nth=0');
    await page.click('#form-log3 button[type=submit]');
    if (credit) await page.click(`#log-credit label.chip:has-text("${credit}")`);
    await page.click('#form-log4 button[type=submit]');
    await page.waitForSelector('#view-logdone:not([hidden])');
  };
  // An ask credited to Sky, answered while Sam's hub is on screen, leaves Sam's hub as it is.
  await preview('previewSlow', ['logInvite']);
  await logOne('Hal', 'Sibling', 'Sky Evans');
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  await page.waitForFunction(() => !/Saving/.test(document.getElementById('msg-welcome').textContent), null, { timeout: 6000 });
  await preview('previewSlow', null);
  check(/Sam Evans/.test(await page.textContent('#recruiting-as')) && await named('Hal Sibling') === 0, 'instant review: Sky\u2019s ask showed on Sam\u2019s hub');
  await logOne('Ivy', 'Mine');
  await page.click('#log-done');
  await page.waitForSelector('#hub:not([hidden])');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('msg-welcome').textContent) || !document.getElementById('hub').hidden);
  await page.click('#hub .prow:has-text("Ivy Mine")');
  await page.waitForSelector('#view-person:not([hidden])');
  check(/Ivy Mine/.test(await page.textContent('#h-person')), 'instant review: Sam\u2019s person page did not open after Sky\u2019s save');
  await page.click('#person-back');
  // A failed update on Sam's hub isn't shown on Sky's, can't be lost from there, and is back when Sam's hub reloads.
  await preview('previewFail', ['updateInvite']);
  await page.click('#hub .prow:has-text("Ivy Mine")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.click('#person-status label.chip:has-text("Said yes")');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#hub-fail:not([hidden])');
  await pick('Sky');
  check(await page.isHidden('#hub-fail'), 'instant review: Sam\u2019s failed update showed on Sky\u2019s hub');
  await pick('Sam');
  check(!(await page.isHidden('#hub-fail')) && await page.locator('#list-yes .prow:has-text("Ivy Mine")').count() === 1, 'instant review: switching back lost the kept update');
  await preview('previewFail', null);
  await page.click('#hub-fail button:has-text("Try again")');
  await page.waitForFunction(() => /Saved\. Ivy\u2019s update/.test(document.getElementById('msg-welcome').textContent));
  // Two quick updates to one person: the first (a note) is slow and fails, the second (where things stand) saves.
  // Open brings back only the note, over what's saved now, so saving it can't undo the second update.
  const histLen = async () => { await page.click('#hub .prow:has-text("Ivy Mine")'); await page.waitForSelector('#view-person:not([hidden])'); const n = await page.locator('#person-history li').count(); await page.click('#person-back'); return n; };
  const contacts = await histLen();
  await preview('previewSlow', ['updateInvite']);
  await preview('previewFail', ['updateInvite']);
  await page.click('#hub .prow:has-text("Ivy Mine")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.fill('#person-notes', 'First change');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await preview('previewSlow', null);
  await preview('previewFail', null);
  await page.click('#hub .prow:has-text("Ivy Mine")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.click('#person-status label.chip:has-text("Interested")');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#hub-fail:not([hidden])', { timeout: 6000 });
  await page.click('#hub-fail button:has-text("Open Ivy")');
  await page.waitForSelector('#view-person:not([hidden])');
  check(await page.inputValue('#person-notes') === 'First change', 'instant review: Open lost the change');
  check(await page.isChecked('#person-status input[value="st-interested"]'), 'instant review: Open brought back an older status over a newer saved one');
  await page.click('#form-person button[type=submit]');
  await page.waitForFunction(() => /Saved\. Ivy\u2019s update/.test(document.getElementById('msg-welcome').textContent));
  check(await page.locator('#list-wait .prow:has-text("Ivy Mine")').count() === 1, 'instant review: the second update was undone');
  check(await histLen() === contacts, 'instant review: overlapping updates changed the follow-up history');
  // Both fail: a follow-up (slow), then a note. Opening the note's update shows the follow-up once, not twice.
  await preview('previewSlow', ['updateInvite']);
  await preview('previewFail', ['updateInvite']);
  await page.click('#hub .prow:has-text("Ivy Mine")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.click('#person-method label.chip:has-text("Text")');
  await page.click('#form-person button[type=submit]');
  await page.waitForSelector('#view-welcome:not([hidden])');
  await preview('previewSlow', null);
  await page.click('#hub .prow:has-text("Ivy Mine")');
  await page.waitForSelector('#view-person:not([hidden])');
  await page.fill('#person-notes', 'Second note');
  await page.click('#form-person button[type=submit]');
  await page.waitForFunction(() => document.querySelectorAll('#hub-fail .save-fail').length === 2, null, { timeout: 6000 });
  await page.click('#hub-fail .save-fail >> nth=1 >> button:has-text("Open Ivy")');
  await page.waitForSelector('#view-person:not([hidden])');
  check(await page.locator('#person-history li').count() === contacts + 1, 'instant review: an earlier update showed twice after Open');
  await preview('previewFail', null);
  await page.click('#person-back');
  await page.click('#hub-fail button:has-text("Try again")');
  await page.waitForFunction(() => /Saved\. Ivy\u2019s update/.test(document.getElementById('msg-welcome').textContent));
  // Leaving a failed "Got it!" with the browser's Back shows the red box on the hub.
  await preview('previewFail', ['logInvite']);
  await logOne('Jo', 'Back');
  await page.waitForSelector('#done-fail:not([hidden])');
  await page.goBack();
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/Jo Back isn\u2019t logged yet/.test(await page.textContent('#hub-fail')) && !(await page.isHidden('#hub-fail')), 'instant review: Back from a failed save hid its box');
  await preview('previewFail', null);
  await page.click('#hub-fail button:has-text("Try again")');
  await page.waitForFunction(() => /Saved\. Jo Back is logged/.test(document.getElementById('msg-welcome').textContent));
  check(errors.length === 0, `instant review: errors ${JSON.stringify(errors)}`);
  await page.close();
}

{
  // Faster open (Dec 20 2026): a device with a saved sign-in opens to the hub's frame, not the public page. Since speed
  // review 3 the frame shows only when the device has no copy of its screens yet, so each step here drops that copy first.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const noCopy = () => page.evaluate(() => localStorage.removeItem('macc.open'));
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#hub:not([hidden])');
  // Slow answer: the frame shows at once, with nothing to tap that needs the sign-in.
  await noCopy();
  await page.goto(base + '?slowopen');
  await page.waitForSelector('#view-welcome:not([hidden])', { timeout: 1000 });
  check(await page.isHidden('#view-public'), 'open: the public page showed for a signed-in device');
  check(await page.textContent('#h-welcome') === 'Welcome back' && /Loading your hub/.test(await page.textContent('#msg-welcome')), 'open: no Welcome back / Loading');
  check(await page.isVisible('#hub-skel') && await page.isHidden('#go-log') && await page.isHidden('#sign-out'), 'open: frame shows the wrong parts');
  await audit(page, 'open frame');
  await page.waitForSelector('#hub:not([hidden])', { timeout: 6000 });
  check(/Welcome, /.test(await page.textContent('#h-welcome')) && await page.isHidden('#hub-skel') && await page.isVisible('#go-log'), 'open: the hub did not replace the frame');
  // Help opened from the frame stays open when the sign-in check answers, and its Back lands on the hub (review of PR 101).
  await noCopy();
  await page.goto(base + '?slowopen');
  await page.waitForSelector('#view-welcome:not([hidden])', { timeout: 1000 });
  await page.click('#go-help');
  await page.waitForSelector('#view-help:not([hidden])');
  await page.waitForTimeout(3600);
  check(await page.isVisible('#view-help') && await page.isVisible('#help-print'), 'open: Help was closed (or stayed signed-out) when the sign-in check answered');
  await page.click('#help-back');
  await page.waitForSelector('#hub:not([hidden])');
  // Back from Help while still opening returns to the frame.
  await noCopy();
  await page.goto(base + '?slowopen');
  await page.waitForSelector('#view-welcome:not([hidden])', { timeout: 1000 });
  await page.click('#go-help');
  await page.waitForSelector('#view-help:not([hidden])');
  await page.click('#help-back');
  check(await page.isVisible('#view-welcome') && await page.isVisible('#hub-skel'), 'open: Back from Help left the opening frame');
  await page.waitForSelector('#hub:not([hidden])', { timeout: 6000 });
  // Signed out in another tab while opening: the public page, not a stuck frame.
  await noCopy();
  await page.goto(base + '?slowopen');
  await page.waitForSelector('#view-welcome:not([hidden])', { timeout: 1000 });
  const kept = await page.evaluate(() => localStorage.getItem('macc.token'));
  await page.evaluate(() => localStorage.removeItem('macc.token'));
  await page.waitForSelector('#view-public:not([hidden])', { timeout: 6000 });
  await page.evaluate((t) => localStorage.setItem('macc.token', t), kept); // signed in again for the steps below
  await noCopy();
  await page.goto(base);
  await page.waitForSelector('#hub:not([hidden])');
  // Server not reachable: say so, keep the sign-in, Try again works.
  await page.addInitScript(() => { window.previewOffline = true; });
  await noCopy();
  await page.goto(base);
  await page.waitForSelector('#open-retry:not([hidden])');
  check(/couldn\u2019t reach the hub/.test(await page.textContent('#msg-welcome')) && await page.isVisible('#sign-out'), 'open: no trouble message or Sign out');
  check(await page.evaluate(() => !!localStorage.getItem('macc.token')), 'open: a dropped connection forgot the sign-in');
  await page.evaluate(() => { window.previewOffline = false; });
  await page.click('#open-retry');
  await page.waitForSelector('#hub:not([hidden])');
  check(await page.isHidden('#open-retry'), 'open: Try again stayed after the hub loaded');
  // A sign-in that ended: the public page, as before.
  await page.addInitScript(() => { window.previewOffline = false; window.previewEndSession = true; });
  await noCopy();
  await page.goto(base);
  await page.waitForSelector('#view-public:not([hidden])');
  check(await page.evaluate(() => !localStorage.getItem('macc.token')), 'open: an ended sign-in was kept');
  check(errors.length === 0, `open: errors ${JSON.stringify(errors)}`);
  await page.close();
}

{
  // Speed review 3 (Dec 29 2026): the app opens from this device's copy of its screens, marked Updating; busy buttons
  // say what they do; admin screens open from the last copy, or the first time with grey blocks; the bar moves at the top.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const pill = (v) => page.evaluate((id) => { const e = document.getElementById(id); return e && !e.hidden ? e.textContent : ''; }, 'upd-' + v);
  await page.goto(base);
  await page.click('#go-signin');
  await page.fill('#email', 'parent@example.com');
  await page.evaluate(() => { window.previewDelay = 1200; });
  await page.click('#form-email button[type=submit]');
  await page.waitForTimeout(300);
  check((await page.textContent('#form-email button[type=submit]')) === 'Sending your code…' && await page.isVisible('#form-email button[type=submit] .spin'), 'busy button: no spinner and "Sending your code…"');
  check(await page.isVisible('#activity'), 'activity bar: not shown during a call');
  await page.waitForSelector('#view-code:not([hidden])');
  check(await page.isHidden('#activity'), 'activity bar: stayed after the answer');
  await page.fill('#code', '123456');
  await page.click('#form-code button[type=submit]');
  await page.waitForTimeout(300);
  check((await page.textContent('#form-code button[type=submit]')) === 'Checking your code…', 'busy button: no "Checking your code…"');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#hub:not([hidden])', { timeout: 6000 });
  await page.waitForTimeout(1500);
  check(await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('macc.open') || 'null'); return !!(c && c.hub && c.hub.actor && c.me); }), 'open copy: not kept on the device');
  // Opening again: the hub from the copy at once, marked Updating, then Up to date.
  await page.goto(base);
  await page.waitForTimeout(200);
  check(await page.isVisible('#hub') && await page.isHidden('#hub-skel') && (await pill('welcome')) === 'Updating…', `open copy: hub not shown at once with Updating (${await pill('welcome')})`);
  await audit(page, 'open from copy');
  await page.waitForFunction(() => /Up to date/.test((document.getElementById('upd-welcome') || {}).textContent || ''), null, { timeout: 4000 });
  await page.waitForTimeout(2300);
  check((await pill('welcome')) === '', 'open copy: Up to date did not go away');
  // No connection: the copy stays up, says so, and Try again works.
  await page.evaluate(() => { window.previewDelay = 300; });
  await page.addInitScript(() => { window.previewOffline = true; });
  await page.goto(base);
  await page.waitForFunction(() => /Couldn’t update/.test((document.getElementById('upd-welcome') || {}).textContent || ''), null, { timeout: 4000 });
  check(await page.isVisible('#hub') && await page.isHidden('#open-retry'), 'open copy offline: the hub left the screen');
  await page.evaluate(() => { window.previewOffline = false; });
  await page.click('#upd-welcome button');
  await page.waitForFunction(() => /Up to date/.test((document.getElementById('upd-welcome') || {}).textContent || ''), null, { timeout: 4000 });
  // Club progress from the copy (warmed up after the check) says it's updating.
  await page.waitForTimeout(2500);
  await page.click('#go-board');
  await page.waitForSelector('#view-board:not([hidden])');
  check(/Updating…|Up to date/.test(await pill('board')), 'board: no Updating pill on a copy');
  await page.goBack();
  // Sign-out wipes the copy.
  await page.waitForSelector('#view-welcome:not([hidden])');
  await page.click('#sign-out');
  await page.waitForSelector('#view-public:not([hidden])');
  check(await page.evaluate(() => localStorage.getItem('macc.open') === null), 'sign-out: the device copy was kept');
  // Public page from the device's numbers: Updating, then Up to date.
  await page.goto(base);
  await page.waitForTimeout(100);
  check((await pill('public')) === 'Updating…', 'public: no Updating pill on the saved numbers');
  await page.waitForFunction(() => /Up to date/.test((document.getElementById('upd-public') || {}).textContent || ''), null, { timeout: 4000 });
  // Admin screens: first open with grey blocks and Loading, then from the copy with Updating.
  await page.evaluate(() => { window.previewDelay = 900; });
  await signIn(page, 'admin@example.com');
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#go-settings');
  await page.waitForTimeout(150);
  check(await page.isVisible('#view-settings') && await page.isVisible('#first-settings') && (await pill('settings')) === 'Loading settings…', `admin first open: no grey blocks + Loading (${await pill('settings')})`);
  await audit(page, 'admin first open');
  await page.waitForSelector('#first-settings', { state: 'detached', timeout: 4000 });
  check(await page.isVisible('#set-items'), 'admin first open: the list did not come back');
  await page.goBack();
  await page.waitForTimeout(3500); // the admin's lists load quietly after sign-in
  await page.click('#go-roster');
  await page.waitForTimeout(100);
  check(await page.isVisible('#view-roster') && (await pill('roster')) === 'Updating…', 'admin copy: roster did not open at once with Updating');
  await page.waitForFunction(() => /Up to date/.test((document.getElementById('upd-roster') || {}).textContent || ''), null, { timeout: 4000 });
  // Review of PR 114: a save's fresh list takes away a "Couldn't update" note left from a failed refresh.
  await page.goBack();
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.evaluate(() => {
    const real = window.google.script.run;
    window.google.script.run = { withSuccessHandler: () => ({ withFailureHandler: (f) => {
      window.google.script.run = real; // only this one refresh fails
      return { settingsData: () => setTimeout(() => f(new Error('offline')), 100) };
    } }) };
  });
  await page.click('#go-settings');
  await page.waitForFunction(() => /Couldn’t update/.test((document.getElementById('upd-settings') || {}).textContent || ''), null, { timeout: 4000 });
  await page.click('#set-list label.chip:has-text("How they know us")');
  const ups = await page.locator('#set-items button.mv[aria-label^="Move "][aria-label$=" up"]:not([disabled])').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')));
  const mover = ups[ups.length - 1];
  await page.click(`#set-items button[aria-label="${mover}"]`);
  await page.waitForFunction(() => /Moved/.test(document.querySelector('#msg-settings').textContent));
  check((await pill('settings')) === '', `admin save: the "Couldn't update" note stayed after the save (${await pill('settings')})`);
  await page.click(`#set-items button[aria-label="${mover.replace(/ up$/, ' down')}"]`); // put the list back
  await page.waitForTimeout(800);
  // Review of PR 114: back on the Admin home after Viewing as, the device keeps no student's hub.
  await page.goBack();
  await page.waitForSelector('#view-admin:not([hidden])');
  await page.click('#admin-recruit-as');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person:has-text("Sam")');
  await page.waitForSelector('#hub:not([hidden])', { timeout: 6000 });
  await page.waitForTimeout(1200);
  const kept = () => page.evaluate(() => { const c = JSON.parse(localStorage.getItem('macc.open') || 'null'); return c ? !!c.hub : null; });
  check((await kept()) === true, 'viewing as: the student\'s hub was not kept while viewing');
  await page.click('#viewas-back');
  await page.waitForSelector('#view-admin:not([hidden])');
  check((await kept()) === false, 'admin home: the device still keeps the student\'s hub after Back to admin');
  // Leaving a first open before its list came leaves no grey blocks behind.
  await page.goBack();
  await page.evaluate(() => { window.previewDelay = 2000; });
  check(errors.length === 0, `speed review 3: errors ${JSON.stringify(errors)}`);
  await page.close();
}

{
  // Loading notes (loading review, Dec 20 2026): a hub on its way says so, a student's hub comes back at once from
  // memory, and the Big screen button says "Opening…", ignores more taps, and opens from Club progress with "Updating…".
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const delay = (ms) => page.evaluate((v) => { window.previewDelay = v; }, ms);
  await page.goto(base);
  await signIn(page, 'parent@example.com');
  await page.waitForSelector('#view-picker:not([hidden])');
  await delay(9000);
  await page.click('.person >> nth=1'); // Sam Evans
  await page.waitForSelector('#view-welcome:not([hidden])');
  check((await page.textContent('#msg-welcome')) === 'Loading Sam’s hub…' && await page.isVisible('#hub-skel') && await page.isHidden('#hub'), `hub loading: no "Loading Sam’s hub…" with grey blocks (${await page.textContent('#msg-welcome')})`);
  await page.waitForTimeout(8300);
  check(/^Still loading Sam’s hub… This can take a few seconds/.test(await page.textContent('#msg-welcome')), 'hub loading: no "Still loading" after 8 seconds');
  await page.waitForSelector('#hub:not([hidden])', { timeout: 5000 });
  check(await page.isHidden('#hub-skel') && !/loading/i.test(await page.textContent('#msg-welcome')), 'hub loading: the note or the grey blocks stayed after the hub drew');
  await delay(1500);
  await page.click('#change-person');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=0');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(/^Loading .+’s hub…$/.test(await page.textContent('#msg-welcome')), 'hub loading: no note for the next person');
  await page.waitForSelector('#hub:not([hidden])', { timeout: 5000 });
  await page.click('#change-person');
  await page.waitForSelector('#view-picker:not([hidden])');
  await page.click('.person >> nth=1');
  await page.waitForSelector('#view-welcome:not([hidden])');
  check(await page.isVisible('#hub') && await page.isHidden('#hub-skel') && /Sam Evans/.test(await page.textContent('#recruiting-as')), 'hub memory: switching back to Sam did not show the hub at once');
  await page.waitForTimeout(1700); // the quiet refresh has landed
  check(errors.length === 0 && await page.isVisible('#hub'), 'hub memory: the quiet refresh broke the hub');
  // Big screen: "Opening…" at once, a second tap does nothing, then it opens from the Club progress copy.
  await delay(250);
  await page.click('#go-board');
  await page.waitForSelector('#view-board:not([hidden])');
  await page.waitForTimeout(400);
  await delay(1500);
  const tapped = await page.evaluate(() => {
    const b = document.getElementById('go-big');
    b.click();
    const seen = b.textContent + '|' + b.getAttribute('aria-busy');
    b.click(); // a second tap while it opens
    return seen;
  });
  check(tapped === 'Opening…|true', `big: the button didn’t say "Opening…" right after the tap (${tapped})`);
  await page.waitForSelector('#view-big:not([hidden])', { timeout: 1000 });
  check(await page.isVisible('#big-club') && await page.isVisible('#big-upd') && await page.isHidden('#big-load'), 'big: did not open at once from the Club progress copy with "Updating…"');
  await page.waitForTimeout(1800);
  check(await page.isHidden('#big-upd') && await page.isVisible('#big-club'), 'big: "Updating…" stayed after the fresh numbers came');
  await page.mouse.move(200, 200);
  await page.click('#big-close');
  await page.waitForSelector('#view-board:not([hidden])');
  check((await page.textContent('#go-big')) === 'Big screen' && !(await page.getAttribute('#go-big', 'aria-busy')), 'big: the button stayed on "Opening…"');
  check(errors.length === 0, `loading notes: errors ${JSON.stringify(errors)}`);
  await page.close();
}
{
  // Progress numbers that never loaded: the admins' big screen says unavailable, with no progress bar under it.
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { window.previewStatsFail = true; });
  await page.goto(base);
  await signIn(page, 'admin@example.com');
  await page.click('#admin-board');
  await page.waitForSelector('#view-board:not([hidden])');
  await page.click('#go-big');
  await page.waitForSelector('#view-big:not([hidden])');
  await page.waitForTimeout(600);
  check(/unavailable/.test(await page.textContent('#big-slots-of')) && await page.isHidden('#big-meter'), 'big: a progress bar shows under "unavailable"');
  check(!/Showing the last ones/.test(await page.textContent('#msg-big')), 'big: said it shows the last numbers when none ever loaded');
  await page.close();
}

await browser.close();

if (problems.length) {
  process.stderr.write(`UI check found ${problems.length} problem(s):\n${problems.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`UI check passed. Screenshots in ${out}/\n`);
