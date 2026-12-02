# Handoff — MACC Judge Recruiting Hub

The living status file. AI tools read it before every task (`AGENTS.md`). The Owner decides what goes here.

## 1. What this is

A mobile-first Google Apps Script web app for the Moorhead Area Communicators Club (an NCFCA club) to recruit community judges for the Moorhead, MN Qualifier on January 28-30, 2027. It shows public progress toward the 356 judge slots needed (club target 380), walks students and parents through recruiting with a wizard, editable scripts, and email templates, tracks invites per student, and matches NCFCA judge registrations to recruiters with plain code rules. Judge, prospect, and roster data live only in a private Google Sheet that no AI ever reads.

## 2. Decisions locked with the Owner

- (2026-11-30) Look: "Open Doors" direction (NCFCA gold and blue), light and dark themes. Plan and mockups: https://claude.ai/artifact/35efm6HxfUFb5royVD1XqZ
- (2026-11-30) Runs as MoorheadJudges@ncfca.org, "Execute as: Me", access "Anyone" (tested Nov 30). Gemini is off and the Apps Script API is on for that account.
- (2026-11-30) Sign-in: Roster tab (email, role, family) plus a 6-digit code emailed from the app; 30-day sessions; a parent can pick which student is recruiting. Admin: Owner only for now.
- (2026-11-30) Data: private "MACC Moorhead Recruiting Tracker" sheet owned by MoorheadJudges@ncfca.org. AI never reads it (hard NCFCA rule); Sheets and Drive file-reading tools are denied in `.claude/settings.json`. Staging uses a separate synthetic-data sheet.
- (2026-11-30) Deploy: merging to `main` deploys through `scripts/deploy.mjs` (no dependencies; Apps Script API) in GitHub Actions. clasp 3.4.1 failed the dependency audit (2 high, 6 moderate), so it is used only once, by the Owner in Cloud Shell, to sign in. The `CLASPRC_JSON` secret waits for RJRC approval; until then the Owner deploys from Google Cloud Shell.
- (2026-11-30) Goals: judges needed = 380 slots / average slots per judge (admin input, default derived from NCFCA's 3-8 judges per family); per student = judges / active students; asks = judges x 1.25. All editable. Milestones: 30% by Dec 25 and 90% by Jan 25, measured against the 356 need.
- (2026-11-30) An "ask" = one per person invited. Leaderboard: signed-in members only, first name and last initial, season and rolling 7 days.
- (2026-11-30) Finals panel shown to families: NCFCA ideal (2 community, 1 alumni competitor, 1 alumni parent, 1 current parent). No imported past-judge or alumni lists.
- (2026-11-30) Charts: filled-area burn-ups (club and per student) with milestones, weekly asks and signups, funnel, round coverage, signups per method, judge mix, participation, and streak.
- (2026-11-30) Admin template library: paste new scripts or email templates as the master copy; people's custom copies get an "updated original" notice.

## 3. Infrastructure

- Google Apps Script (V8) web app served with HtmlService, deployed as "Execute as: Me" (MoorheadJudges@ncfca.org), access "Anyone"
- Google Sheets as the datastore (private tracker spreadsheet, ID kept in Script Properties)
- Plain HTML, CSS, and JavaScript front end; no framework
- Node.js 22 for local tests (`node --test`) and tooling; no dependencies. Deploys use `scripts/deploy.mjs` (Apps Script API); see `docs/deploy.md`
- GitHub Actions for CI and, once approved, deploy on merge

## 4. Still open (Owner)

- [ ] Apply the GitHub settings in `docs/branch-protection.md`
- [ ] Add the `GEMINI_API_KEY` repository secret (the Gemini review arrives with CI in PR 0b)
- [ ] Google Cloud project behind that key: a budget with email alerts (Billing → Budgets & alerts), and a daily request quota on the Generative Language API (APIs & Services → Quotas) so a runaway run has a ceiling. Billing export to BigQuery only if per-run costs need a closer look; each run's job summary already shows tokens and estimated cost.
- [ ] Ask the RJRC whether storing the `CLASPRC_JSON` deploy secret for MoorheadJudges@ncfca.org is OK
- [ ] Create an empty "MACC Tracker - STAGING" sheet owned by MoorheadJudges@ncfca.org
- [ ] Turn off "Editors can change permissions and share" on the tracker sheet
- [ ] Provide the club roster and the NCFCA judge-list paste format (later phases)

## 5. Next tasks for AI (in order)

1. Owner: one-time deploy setup in `docs/deploy.md` (Parts A and B now; Part C after RJRC approval).
2. Phase 1 (target Dec 11): public page, sign-in and roster, "who's recruiting" picker, log-an-invite wizard, personal hub, club burn-up with manual daily slot entry, resources, prayer, scripts and templates (read and copy).
3. Phase 2 (target Dec 20): rich-text editing per person, print and display modes, practice tips and drills, leaderboards, organization tracker, admin settings, lookups, and template library, weekly and funnel charts.
4. Phase 3 (target Jan 6): NCFCA paste import, rule-based matching and review queue, per-student signups and slots, remaining charts.
5. Phase 4 (target Jan 15): final-two-weeks daily mode, polish, family quick-start guide.

## 6. Source docs

- `AGENTS.md`, `GOVERNANCE.md`, `docs/ai-lessons.md`
- `docs/architecture.md`, `docs/data-model.md`, `docs/no-ai-policy.md`, `docs/deploy.md`
- NCFCA: 2027 Judge Recruitment Supplement, Family and Club Recruiting 101, Cold-Contact Best Practices, Social Media Policy and Ideas, Praying for Recruitment Efforts, Judge Invitation Videos (provided by the Owner)
- Moorhead, MN Qualifier: https://ncfca.org/tournaments/moorhead-mn-qualifier/ (judge sign-up: https://myplace.ncfca.org/set-judge-tournament/8a24785a-bcc8-46d5-bbc3-20280e5df119)
