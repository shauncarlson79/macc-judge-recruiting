# No-AI policy for judge data

**NCFCA rule: absolutely no AI ever reviews judge entry information.** This covers prospects, registered judges,
roster entries, contact details, and notes. AI tools may help write and review the app's **code** only.

## What this means in practice

| Area | Rule | How it's enforced |
|---|---|---|
| The tracker sheets | No AI tool opens, queries, exports, or summarizes the production or staging tracker. | `.claude/settings.json` denies the Google Sheets tools and the Google Drive file-reading tools. `AGENTS.md` §11 states the rule. |
| Sheet IDs | The production spreadsheet ID never appears in the repo. | Kept in Script Properties. The no-AI guard test fails on spreadsheet links and anything shaped like a file ID. |
| App code | The app never sends data to an AI or any third-party service. | No outbound network calls. The guard test fails on `UrlFetchApp`, `fetch`, AI service names, or hosts not on the allowlist. |
| Matching | Linking NCFCA registrations to recruiters uses plain code rules (exact email, exact phone, then name plus referrer). | Code review; the rules are unit-tested with synthetic data. |
| Tests, mockups, screenshots | Synthetic data only. | `AGENTS.md` §5 and the PR safety checklist. |
| Code review bot | The Gemini review sees PR code diffs only. | The repo never contains real data (see the rows above). |
| Google Workspace | Gemini features are off for MoorheadJudges@ncfca.org and the tracker sheet. | Owner checklist below. |
| Deploys | The deploy pipeline pushes code. It never reads sheet data. | `scripts/deploy.mjs` only uploads `src/` through the Apps Script API; the Apps Script project, not CI, reads the sheet at run time. AI tools are blocked from running it. |

## Owner checklist

- [x] Gemini in Google Workspace is off for MoorheadJudges@ncfca.org (confirmed 2026-11-30)
- [ ] The tracker is shared only with MoorheadJudges@ncfca.org and the Owner's accounts
- [ ] "Editors can change permissions and share" is off on the tracker
- [ ] The staging sheet holds synthetic data only
- [ ] Nobody pastes tracker contents into an AI chat, including when asking for help with the app

## If it ever happens

Treat it as an incident (`GOVERNANCE.md` §8): stop, note what data was exposed and to which tool, tell the RJRC,
remove any copies you control, and close the gap in settings or tooling before carrying on.
