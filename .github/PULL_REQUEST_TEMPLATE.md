## Summary
<!-- Lead with "Fixes #N" or "Closes #N" when applicable. One or two sentences. -->

## Intent
<!-- What is true after merge? What is explicitly OUT of scope? Reminder: Merging to `main` deploys the live Apps Script web app. -->
- [ ] Build plan approved by the Owner before work started (AGENTS.md §2B); approved plan pasted here

## AI Disclosure (required)
- [ ] No AI was used in this PR
- [ ] AI-assisted. Tool: `________` Used for: `________`
- [ ] I read and understand every changed line, and can explain it without the AI

## Tier check
- [ ] This PR touches **no** Tier 1 files (governance, `.claude/`, `.github/`)
- [ ] If it touches Tier 1 or Tier 2 files, they are listed here and the reason is stated: ____________
- [ ] Dependency changes only: pinned version, lockfile committed, license: ____________

## Test plan
- [ ] Build passes locally: `npm run check`
- [ ] Tests: `npm test` and `npm run lint` pass; tests added or changed: ____________
- [ ] Migrations applied locally, if any
- [ ] Adds a migration? Production apply planned right after merge (run the `setup()` schema function from the Apps Script editor as MoorheadJudges@ncfca.org, Owner's OK)
- [ ] Web check, if UI changed: phone (~390 px) and desktop widths, light and dark themes, keyboard navigation, color contrast (AA). Results: ____________

## Public copy (if any user-facing text changed)
- [ ] Facts, dates, names and numbers checked against ncfca.org (the Moorhead, MN Qualifier page and the judge pages) and the Owner's judge recruitment meeting notes. Source: ____________
- [ ] Owner read and edited the copy; voice fits the brand guide
- [ ] Follows the project's public-voice rules (`AGENTS.md` §11); no invented quotes or testimonials

## Safety checklist
- [ ] No secrets, tokens, keys, or secret-file (`.env`-style) content added
- [ ] No real personal data in code, tests, fixtures, logs, or screenshots
- [ ] Email/phone never exposed publicly (HTML, public API, client JS)
- [ ] No new dependencies (or each is justified, licensed, and approved)
- [ ] Input validated, output escaped, database queries parameterized at new boundaries
- [ ] No unrelated refactors or formatting changes
- [ ] Rollback plan is clear (revert merge, or redeploy the previous Apps Script version; migrations need their own): ____________

## Security checklist (required if this touches auth, email sending, integrity-critical logic, data export/import/deletion, migrations, or legal text)
- [ ] Not applicable
- [ ] Inputs validated and outputs escaped (XSS, injection)
- [ ] Auth and access checks run server-side, not only by path or UI
- [ ] No secrets or personal data in code, logs, or test fixtures
- [ ] CSRF, bot protection, and rate limits considered on state-changing endpoints
- [ ] Third-party scripts, embeds, and new network calls justified
- [ ] Error paths fail closed and do not leak details
- [ ] Short threat note: what could go wrong, how it is handled: ____________

## Human review (Owner completes)
- [ ] I read the diff, not just the summary
- [ ] CI is green and required checks ran
- [ ] The AI Disclosure above is accurate
- [ ] Post-merge smoke test planned (the project's steps in `GOVERNANCE.md` §7)

<!-- PR was opened as DRAFT. Only the Owner marks it ready and merges. Adjust these sections to the project's needs when the kit is installed. -->
