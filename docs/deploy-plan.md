# Deployment plan: first deploy, sample-data test, then production

**Status:** proposed, for the Owner to review (Dec 5, 2026). Nothing in it has been done yet.
**Goal:** get the app live as it is now (Phases 1 and 2), test it on staging with made-up data, then set up
production, all before Phase 3 starts. Staging keeps its made-up data for good, as the place every change is tried
before production (Owner decision, Dec 6).
**How it gets used:** after the Owner approves this PR, Claude follows it step by step in Claude's built-in browser.
It stops at every **Shaun does this** step and waits for the Owner. `docs/deploy.md` is still the full reference;
this page is the order of work for the first deploy.

## Decisions

| Topic | Decision |
|---|---|
| Hosting | Google Apps Script web app, "Execute as: Me" (MoorheadJudges@ncfca.org), access "Anyone". Data lives in Google Sheets. No change from `docs/architecture.md`. |
| How code gets deployed | **By hand from Google Cloud Shell** (`docs/deploy.md` Part E). The `CLASPRC_JSON` GitHub secret stays unset, so the Deploy workflow keeps showing "Deploy skipped." Switching to deploy-on-merge comes later (step 9). |
| Environments | Two Apps Script projects. Staging: **MACC Judge Hub – STAGING**. Production: **MACC Judge Hub**. |
| Staging data | The Owner's sample spreadsheet (owned by MoorheadJudges@ncfca.org, edit access for the Owner) **is** the staging tracker. It only ever holds made-up data, and it keeps that data for good so every change can be tried there first (Dec 6). |
| Production data | **MACC Moorhead Recruiting Tracker**. No sample data ever goes in it. No AI tool reads it, ever. |
| Sample emails | Aliases on the club inbox: `moorheadjudges+<alias>@ncfca.org`. Every sign-in code lands in the MoorheadJudges inbox. |
| AI and Sheets | The repo blocks AI tools from Google Sheets (`.claude/settings.json`, `docs/no-ai-policy.md`). The Owner made **one exception: the staging sample sheet**. Claude may write to and read that sheet only. It never opens the production tracker or any other sheet. |

## Who does what

- **Shaun does this** (marked below): typing passwords and 2-step codes, clicking Google's **Allow** screens, every
  Cloud Shell command, and anything else that touches a credential or the production tracker. Claude never types a
  password, never sees the clasp login file, and never opens the production sheet.
- **Claude does this:** clicking through script.google.com and GitHub settings, filling the staging sample sheet,
  testing the staging app, and wiping the staging data. Everything happens in Claude's browser, signed in as
  MoorheadJudges@ncfca.org.
- Claude reports at the end of each step and waits for "go" before moving to the next one.

## Step 0: Before starting (Shaun does this, about 5 minutes)

1. Open the Claude desktop app, open the built-in browser, go to https://accounts.google.com, and sign in as
   **MoorheadJudges@ncfca.org**. Sign out of any other Google account in that browser first, so nothing gets made
   under the wrong account.
2. In the same browser, sign in to https://github.com as **shauncarlson79**.
3. Confirm that the Apps Script API is still on at https://script.google.com/home/usersettings. It was turned on
   Nov 30.
4. Tell Claude "go: step 1."

## Step 1: Fill the staging sample sheet (Claude does this)

1. Rename the sample spreadsheet to **MACC Tracker – STAGING**.
2. Create one tab per table in `src/shared/schema.js`, with the exact header row. Claude builds the headers from that
   file and doesn't type them by hand, so they can't drift.
3. Fill in the lookup tabs (`Config`, `Milestones`, `JudgeTypes`, `Relationships`, `ContactMethods`, `Statuses`,
   `OrgCategories`) with exactly the starter values and IDs that `setup` would create (`Schema.SEEDS`), so the
   sample rows can refer to them.
4. Add made-up rows. They're written as plain text (RAW), so dates and `TRUE`/`FALSE` stay exactly as typed:

| Tab | Sample rows |
|---|---|
| `Families` | 6 families (for example, "Sample Anderson"). Every name starts with **Sample** so it's obviously fake. |
| `Roster` | 1 admin (`moorheadjudges+admin@ncfca.org`), 6 parents, 9 students (emails like `moorheadjudges+s-anna@ncfca.org`), plus 1 student with no email and 1 inactive person. |
| `Invites` | About 40 made-up people, spread across every status, judge type, and relationship. A few are finals candidates. Phone numbers use 555-01xx. Emails use `example.com`. |
| `Contacts` | 1 to 3 contacts per invite, a few with a follow-up date today or overdue. |
| `Organizations` / `OrgContacts` | 8 made-up organizations across the categories, some claimed and some not. |
| `Snapshots` | One `manual` row per day from Nov 15 to Dec 5, growing toward about 25% of the 356 need, so the burn-up and milestones have something to draw. |
| `ScriptLibrary` | 2 sample scripts and 1 email template, so library edits and "My copy" can be tested. |
| `Sessions`, `UserScripts`, `AuditLog`, `Imports`, `RegisteredJudges`, `Matches`, `Resources` | Left empty (headers only). The app fills them during testing. |

5. Claude posts a summary of the row counts, and the Owner can look the sheet over.

## Step 2: Create the two Apps Script projects (Claude does this, Shaun clicks Allow)

For **staging first**, then **production**:

1. At https://script.google.com click **New project** and name it (**MACC Judge Hub – STAGING** / **MACC Judge Hub**).
2. **Project Settings** (gear) → copy the **Script ID** into Claude's notes for this session (not the repo).
3. **Script Properties → Add script property:** `TRACKER_ID` = the sheet's ID. Staging uses the sample sheet.
   **Production: Shaun does this.** Open the production tracker yourself, copy the long part of its address between
   `/d/` and `/edit`, and paste it as the value. Claude never opens that sheet.
4. **Deploy → New deployment →** gear → **Web app**. Execute as **Me**, access **Anyone** → **Deploy**.
   **Shaun does this:** click through the **Allow** screens if Google shows them.
5. Copy the **Deployment ID** and the **Web app URL**.

## Step 3: Add the GitHub variables (Claude does this)

At https://github.com/shauncarlson79/macc-judge-recruiting/settings/variables/actions, add `STAGING_SCRIPT_ID`,
`STAGING_DEPLOYMENT_ID`, `STAGING_WEBAPP_URL`, `PROD_SCRIPT_ID`, `PROD_DEPLOYMENT_ID`, and `PROD_WEBAPP_URL`.
These are IDs, not passwords (`docs/deploy.md` Part B). Writing them down now means the CI switch later only needs
the secret.

## Step 4: Sign in to clasp once in Cloud Shell (Shaun does this, about 5 minutes)

This makes the login file the deploy script uses. It stays in your Cloud Shell and never goes to GitHub or Claude.

1. In the browser signed in as MoorheadJudges@ncfca.org, open https://shell.cloud.google.com. Wait for the terminal
   prompt (`$`) at the bottom. If it asks you to authorize Cloud Shell, click **Authorize**.
2. Paste this command and press Enter:

   ```bash
   npx --yes @google/clasp@3.4.1 login --no-localhost
   ```

3. It prints a long link. Open it, choose **MoorheadJudges@ncfca.org**, and click **Allow**. Copy the code (or the
   whole address of the page you land on, if it asks for that), paste it back into Cloud Shell, and press Enter. It
   should say you're logged in.
4. Get the code (the repo is private):

   ```bash
   git clone https://github.com/shauncarlson79/macc-judge-recruiting.git
   ```

   When it asks for a username, type `shauncarlson79`. For the password, paste a GitHub **fine-grained personal
   access token** with read-only **Contents** access to this one repo. Make one at
   https://github.com/settings/personal-access-tokens/new, set it to expire in 7 days, and don't save it anywhere
   else.
5. Tell Claude "step 4 done." Don't paste the token or anything from `~/.clasprc.json` into the chat.

## Step 5: Deploy to staging and run setup (Shaun runs commands, Claude clicks)

1. **Shaun does this** in Cloud Shell. Claude gives you the exact line with the staging IDs filled in, ready to paste:

   ```bash
   cd ~/macc-judge-recruiting && git pull && npm test && SCRIPT_ID=STAGING_SCRIPT_ID DEPLOYMENT_ID=STAGING_DEPLOYMENT_ID npm run deploy -- --description "first staging deploy $(git rev-parse --short HEAD)"
   ```

   Pass looks like this: the tests show `fail 0`, and the deploy ends by saying it updated the deployment to a new
   version. If anything shows red, stop and paste just the error line to Claude.
2. **Permissions (Shaun does this):** in the staging project's editor, choose `health` in the function menu, click
   **Run**, then **Review permissions → MoorheadJudges@ncfca.org → Allow**.
3. **Claude:** add the Script Property `ALLOW_SETUP` = `yes`, run `setup`, and check the log. The tabs already exist,
   so it should add nothing and seed nothing. If it adds columns, the sample sheet was missing them; Claude reports
   which ones.
4. **Claude:** add the Script Property `MAIL_MODE` = `live`. This is safe on staging because every Roster email is a
   club-inbox alias.

## Step 6: Test staging with the sample data (Claude does this, about 45 minutes)

Claude opens the staging Web app URL and checks each item. Sign-in codes land in the MoorheadJudges inbox, which
may hold real people's emails, so **Shaun does this:** when Claude asks, read the newest code for the named alias
and type just the 6 digits into the chat. That's about 6 sign-ins in total. Codes are limited to 3 per email per
15 minutes. Each item is checked on a phone-sized window and a desktop window, in light and dark themes.

| Area | Pass looks like |
|---|---|
| Public page (signed out) | Shows slots filled, judges, need and target, milestones, and days left, matching the latest `Snapshots` row. **No names, emails, or phone numbers anywhere** (also checked in the page source and network responses). |
| Sign-in | A code arrives for `+admin`, `+s-anna`, and a parent alias. A wrong code is refused. An inactive person and an unknown email get no code and no hint that the email exists. Sign-out works. |
| Who's recruiting | A parent can pick each of their own students, and only those. |
| Personal hub and wizard | Logging an invite adds one row to `Invites` and one to `Contacts`, and the ask count goes up by 1. A follow-up contact does **not** add an ask. Changing a status moves it through the funnel. A duplicate warning appears for a repeated name or email. A name starting with `=` is saved with a leading apostrophe. |
| Club progress and big screen | The burn-up draws Nov 15 to Dec 5 with milestone lines. The weekly and funnel charts match the sheet. The big-screen mode fits a TV-sized window. |
| Leaderboards | Signed-in members only. First name and last initial only. Season and rolling 7 days. Ties share a place. |
| Organizations | Claiming an organization stops a second family from claiming it. Contacts save. |
| Guide, scripts, and library | Scripts show. "My copy" edits save. After an admin edits the master, the "updated original" notice appears. Print view looks right. |
| Admin: Settings, Roster, Library | Only `+admin` can open them. A student alias gets refused. Changes save and add `AuditLog` rows. A bad value (text in `slot_need`) falls back without breaking the page. |
| Audit and privacy | Every change has an `AuditLog` row. `summary` never repeats contact details. `Sessions` holds only hashes. |

Claude reports pass or fail per row with a screenshot. Bugs become proposed issues (not built) for the Owner to
approve.

## Step 7: Keep staging as the test copy (changed Dec 6: no wipe)

The Owner decided to keep the made-up data in staging for good, so every change is published and tried there before
production. The sample data never left staging, so production is already clean.

1. Keep every staging tab as it is, sample rows included. `MAIL_MODE` stays `live`: every Roster email is a
   club-inbox alias, so sign-in codes keep landing in the MoorheadJudges inbox.
2. Remove any **real** person's details that got into staging during testing (only that row), so the sheet holds
   made-up data only.
3. If the sample data gets messy, refill it from step 1 (see Rollback).

### Every change after this

1. The Owner merges the approved PR to `main`.
2. **Staging:** in Cloud Shell, pull `main` and run the step 5.1 line (staging IDs). Try the change on the staging
   web app with the sample data.
3. **Production:** only once staging looks right, run the step 8.2 line (production IDs).

Until step 9, both deploys are by hand; merging alone deploys nothing.

## Step 8: Production (after the Owner says "go: production")

1. **Shaun does this:** open the production tracker → **File → Make a copy** → "Tracker backup 2026-12-DD". Keep it
   private.
2. **Shaun does this** in Cloud Shell: the same command as step 5.1 with the **production** IDs. Claude gives you the
   line ready to paste. Pull `main` first, and deploy only from `main`.
3. **Shaun does this:** in the production project's editor, run `health` and click **Allow**.
4. **Shaun does this:** add the Script Property `ALLOW_SETUP` = `yes`, run `setup`, and read the summary out loud to
   Claude (tab and column names only, no data). Claude doesn't open the production project's sheet.
5. **Shaun does this:** add `MAIL_MODE` = `live`. In the tracker's **Roster** tab, add your own admin row (see
   `docs/deploy.md`, "first admin").
6. **Production check (Claude, signed out only):** the public page loads, shows the real totals (zeros until the
   first snapshot), and leaks no personal data. **Shaun does this:** sign in once with your admin email and confirm
   the hub and the admin screens open.
7. Share the production Web app URL. It stays the same for every future deploy.

## Step 9 (later): Switch to deploy-on-merge

Once someone OKs storing the deploy credential in GitHub, follow `docs/deploy.md` Part C to add the `CLASPRC_JSON`
secret. Every merge to `main` then deploys production automatically, and manual workflow runs deploy staging. Until
then, every deploy repeats step 5.1 (staging) or step 8.2 (production) by hand, staging first (step 7).

## Rollback

- **Bad deploy:** in that project's Apps Script editor → **Deploy → Manage deployments** → pencil → choose the
  previous **Version** → **Deploy**. The URL stays the same. This takes under a minute and can be done from a phone
  browser.
- **First deploy goes wrong:** archive the deployment (Manage deployments → Archive). Nobody has the link yet, so
  nobody is affected.
- **Bad setup on production:** `setup` only adds, so nothing is lost. Extra columns can stay. Restore from the
  step 8.1 backup only if data was hand-edited by mistake.
- **Bad sample data:** delete it and refill it from step 1. Staging only.
- **Revoke deploy access:** remove "clasp" at https://myaccount.google.com/permissions (signed in as
  MoorheadJudges@ncfca.org), and delete the GitHub token from step 4.

## Open questions for the Owner

1. Which email should be the production admin: shaun@… or MoorheadJudges@ncfca.org itself? *Recommendation: your
   personal address, so club-inbox access and admin access stay separate.*
2. Should Claude read sign-in codes from the MoorheadJudges inbox itself (only searching for the code emails)?
   *Recommendation: no. That inbox may hold real judges' details, so Shaun relays the codes.*
3. ~~After step 7, should `MAIL_MODE` stay `live` on staging?~~ Settled Dec 6: yes, staging stays a working test
   copy.
