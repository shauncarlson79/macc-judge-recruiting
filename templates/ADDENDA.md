# ADDENDA.md — Risk-Profile Add-ons

**This repo declares `{{RISK_PROFILE}}`.** See `GOVERNANCE.md` §7 for which sections apply and why.

Pick the profile declared at the top of `AGENTS.md`. Everything in `AGENTS.md` and `GOVERNANCE.md` still applies; these add to it.

---

## LOW — personal tools, prototypes, no real users or data

- Baseline rules only.
- Still: no push, no PR, no merge without the approval phrase.
- Branch protection on `main` is recommended (require PR, block force-push).
- Prototype code must not be promoted to STANDARD or HIGH without a review pass and a profile change in `AGENTS.md`.

## STANDARD — real users, public websites, internal tools

- Branch protection on `main` is **required**: PR required, 1 approving review, code-owner review, conversations resolved, stale approvals dismissed on push, signed commits, no force-push, no bypass (including admins).
- Required status checks: build, tests, lint, secret scan, dependency audit.
- Tier 2 changes need Owner + 1 reviewer.
- Dependency changes: pinned versions, lockfile committed, license noted in the PR.
- Web changes: check mobile and desktop widths, keyboard navigation, and color contrast. Note results in the PR.
- Security-sensitive changes link a short threat note (what could go wrong, how it is handled).
- Log no personal data. Error messages never reveal internals.

## HIGH — payments, enrollment, donor/student/voter data, public communications

Examples: payment or enrollment flows, donor or family records, campaign sites and messaging, anything speaking publicly for an organization, anything with legal or reputational exposure.

**Two-person rule.** Every Tier 2 and Tier 3 PR needs approval from **two humans** (one may be the Owner). The author of the PR (human or the human operating the AI) never counts as their own approver.

**Human-only zones.** AI may draft but a human must write, review line by line, or execute:

- Payment logic, webhook handlers, refunds, receipts, tax or compliance language.
- Authentication, session handling, access control, password and token flows.
- Anything that sends email, SMS, or social posts, or publishes pages to the public.
- Data export, import, deletion, backups, and schema migrations on real data.
- Legal text: privacy policies, terms, disclaimers, FEC or other campaign disclaimers, tax-exempt language.

**Public statements and campaign/organization voice.**

- AI drafts are never published directly. A named human reads, edits, and takes responsibility for every public word.
- Facts, quotes, dates, numbers, and attributions in public copy are verified against a primary source and the source is noted in the PR.
- No AI-generated testimonials, endorsements, reviews, or quotes attributed to real people.
- Required legal disclaimers (e.g., "Paid for by…") are checked by a human before every release.

**Data protection.**

- Real records never enter AI prompts, tests, fixtures, screenshots, or logs. Use synthetic data only.
- Secrets live only in the platform's secret store, never in the repo, `.env` committed files, or AI context.
- Data retention and deletion changes require an RFC.

**Release safety.**

- Deploys are manual, done by the Owner, from a tagged commit, after CI is green.
- Written rollback steps accompany every release.
- Post-release smoke test: login, the primary transaction, and one failure path.

**Manual security checklist (every HIGH PR, reviewer completes):**

- [ ] Inputs validated and outputs escaped (XSS, injection)
- [ ] AuthN/AuthZ checks are server-side, not only in the UI
- [ ] No secrets or personal data in code, logs, or test fixtures
- [ ] CSRF and rate limits considered on state-changing endpoints
- [ ] Third-party scripts, embeds, and new network calls justified
- [ ] Error paths fail closed and do not leak details
- [ ] Rollback plan is written and credible
