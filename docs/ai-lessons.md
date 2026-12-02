# AI lessons — rules that cost hours when missed

Read this before your first build in this repo. Every line came from something that broke on an earlier
project (Shaun Carlson's Lake Lights & Holiday Nights build, Nov 2026). When something breaks here, add one line.
Stack-specific sections only apply when the stack matches; delete the ones that don't.

## Process

- Plan first: no branch, edit or commit before the Owner approves the build plan (`AGENTS.md` §2B), including size and test plan.
- Past the size estimate: stop and ask again with a new estimate. L means split; XL means RFC.
- Every gate is a push notification plus a question whose first button is the exact approval phrase and second is **Revise**.
- Approval for a PR is not approval to merge, mark ready, or deploy. Only the Owner merges.
- A merged PR's issue: make sure it closed (use `Fixes #N`) and remove every `triage:*` label.
- Public copy (legal text, privacy, prices, dates) must match what the code actually does. Check each promise against the code before asking for approval.

## Git and CI

- Never force-push or rewrite pushed history. A bad commit gets a new clean branch and a new PR.
- Fake secrets in tests are built at runtime (`"ab".repeat(16)`), or gitleaks fails the PR and history can't be rewritten to fix it.
- A CI job that dies in seconds with no runner assigned needs the Owner to re-run it. Don't push to retrigger.
- An AI review that fails with a tool error gets one retry (`@gemini-cli /review`), then stop.
- Reproduce every review finding before fixing it. Gemini re-reviews fix pushes automatically (new changes only) only while its latest review had a MEDIUM or worse finding, up to 3 follow-ups; once a review is clean or the 3 are used, ask the Owner before each further review with a summary and risk check (`AGENTS.md` §2). Never ask for a fresh review of the whole branch.
- Each Gemini review is one model call (Dec 2026): the workflow sends the diff and changed files once and posts one review. An agent loop that calls tools for many turns re-sends the whole conversation every turn and costs far more for the same findings. Check the job summary for each run's tokens and estimated cost.
- Commit each logical chunk as soon as it passes; don't sit on one big uncommitted change.

## Web

- Bump the cache-busting `?v=` of every changed CSS or JS file, and update the tests that pin it.
- `display: block` (or any display rule) on an element beats `[hidden]`: add `.thing[hidden] { display: none; }`.
- A dialog's Cancel button needs `type="button"`, or Enter submits as Cancel.
- Check phones (iPhone 13) and desktop (1280 px), light and dark: no sideways scroll, 44 px touch targets, no console errors.
- An element screenshot can show a sticky header over it; check overlap in a full-page shot before calling it a bug.
- Preview iframes for emails need a CSP that allows inline styles; an email's `<style>` block may still be blocked (fine).
- Client code waiting on async responses: ignore late answers for an older request or a different item (sequence number + id).
- Disable action buttons until the data they need has loaded.
- Date ranges like "seasons" are computed in the project's time zone, not the device's.

## Data and email

- Real records never go into prompts, tests, fixtures, screenshots or logs.
- Email features are tested in a log-only mode first; nothing sends from a dev or preview environment.
- Every bulk email has its own unsubscribe link and List-Unsubscribe headers; never send without a working link.
- Sends are resumable and never double-send: one row per recipient, claim rows atomically, never resend a row a dead batch claimed.
- Check-then-write in two statements races: re-check the row count of the write, or do both in one transaction.
- Validate types, not just membership: `Object.hasOwn` accepts `["news"]`; require strings first.
- SQL keywords (`all`, `order`, ...) used as column aliases must be quoted.

## Project lessons

- GitHub Actions `a && b || c` is not if-then-else: when `b` is empty it returns `c`. Pick values in a shell step and fail on empty ones (PR #3 review: a missing production variable fell back to staging).
- A `printf | grep -q '^...$'` check passes if any one line matches, so a value with a line break slips through. Use bash `[[ $v =~ $re ]]` for whole-string checks (PR #3, `$GITHUB_ENV` injection).
- clasp 3.4.1 failed `npm audit` (zod, glob, minimatch). Deploys use the dependency-free `scripts/deploy.mjs`; run clasp only to sign in.
- Apps Script web apps let any browser call a top-level function whose name doesn't end in `_` (`google.script.run`). Admin or one-time functions need a server-side check or a trailing `_`; `test/schema.test.js` pins the public list (PR #5 review: `setup()` was callable by anyone).
- Call `SpreadsheetApp.flush()` before releasing a `LockService` lock, or the next execution can read a stale `getLastRow()` and overwrite a row (PR #5 review).
- In plain-text (`@`) cells, Google Sheets keeps a leading apostrophe as part of the value. Escape on write and unescape exactly one on read (`Db.toCell` / `Db.fromCell`).
- (add one line here each time something breaks in this repo)
