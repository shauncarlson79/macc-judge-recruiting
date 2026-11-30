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
- Reproduce every review finding before fixing it. Fixes get one review of the fixes only, never a fresh review of the whole branch.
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

## Stack: Cloudflare Workers + D1 (delete if not this stack)

- Workers Free allows about 50 D1 queries per request; batch work to fit (e.g. 20 emails per request at 2 queries each).
- `UPDATE ... RETURNING` works on D1 for atomic claims.
- `src/index.js` may only export the Worker handler; put shared state (caches) in a lib module.
- Deploys don't run migrations: apply remote migrations right after merge, with the Owner's OK.
- Preview (non-production) builds use the same bindings as production: they touch real data.
- A Workers Builds failure "build token belongs to a user who has left" needs the Owner to set a new build token.

## Project lessons

- (add one line here each time something breaks in this repo)
