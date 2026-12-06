# Deploying the Judge Hub

How code gets from GitHub to the live web app, and the one-time setup only the Owner can do. Everything here is
done signed in as **MoorheadJudges@ncfca.org** unless it says GitHub.

**How it works after setup:** merge an approved PR to `main` → the **Deploy** workflow uploads `src/` to the
production Apps Script project, saves a numbered version, and points the existing web-app deployment at it. The link
people use never changes. Staging works the same way, but only when you start it. A manual run always goes to
staging; production only ever deploys from `main`.

The deploy script (`scripts/deploy.mjs`) has no dependencies and only uploads code. It never reads the tracker sheet.

## Part A: Google setup (once)

1. **Apps Script API:** on at https://script.google.com/home/usersettings (done Nov 30).
2. **Staging sheet:** create an empty Google Sheet named **MACC Tracker – STAGING**. It will only ever hold made-up
   test data, and it keeps that data so every change can be tried there before production.
3. **Two Apps Script projects:** at https://script.google.com click **New project** twice and name them
   **MACC Judge Hub** and **MACC Judge Hub – STAGING**.
4. **For each project:**
   1. Open **Project Settings** (gear icon) and copy the **Script ID**.
   2. Under **Script Properties**, click **Add script property**: name `TRACKER_ID`, value = the ID of that
      project's sheet (the long part of the sheet's address between `/d/` and `/edit`). Production uses
      **MACC Moorhead Recruiting Tracker**; staging uses **MACC Tracker – STAGING**.
   3. Click **Deploy → New deployment**, click the gear next to "Select type" and choose **Web app**. Set
      **Execute as: Me** and **Who has access: Anyone**, then **Deploy** and allow the permissions.
   4. Copy the **Deployment ID** and the **Web app URL**.

The sheet IDs stay in Script Properties only. Never paste them into GitHub, the repo, or an AI chat.

**After the first deploy to each project (Part D), allow its permissions once.** The projects start empty, so Google
hasn't yet asked to let the app use Sheets and send email. Open each project in the Apps Script editor, pick
`health` in the function menu, click **Run**, and click **Allow** on the permission screens. Do this again only if a
future PR changes the scopes in `src/appsscript.json` (the PR will say so).

**Then build the tracker tabs.**

1. **Production only: back up first.** Open the tracker sheet, then **File → Make a copy**, and name it with today's
   date (for example, "Tracker backup 2026-12-02"). Keep it private.
2. In the project's **Project Settings → Script Properties**, add `ALLOW_SETUP` with the value `yes`. This one-time
   flag is required because a browser can call any top-level function in a web app; without it, `setup` refuses to run.
3. In the editor, pick `setup` and click **Run**. It creates every tab and column from `docs/data-model.md` and fills
   in the starter lists (settings, milestones, judge types, and so on). It removes the `ALLOW_SETUP` flag when it finishes.

`setup` never deletes or overwrites anything, so it's safe to run again (repeat steps 1–3) after any PR that adds
columns; the PR will say when. Do staging first, look it over, then production.

**Staging check after the first setup:** add a test row in the staging sheet's Families tab with a name like
`+1 test`, open it through the app once sign-in exists, and confirm it shows without a leading apostrophe.

**Turn on sign-in email and add yourself as the first admin** (until the roster screen exists):

1. In each project's **Script Properties**, add `MAIL_MODE` = `live`. Without it, sign-in codes are never emailed
   (the app fails closed). On staging, keep the roster to your own email addresses.
2. In the sheet's **Roster** tab, add one row for yourself: a short `id` (for example `r-shaun`), your `email`,
   `first_name`, `last_initial`, `role` = `admin`, `is_student` = `FALSE`, `active` = `TRUE`. Leave `family_id` blank.
3. Sign in through the app with that email (once the sign-in screens ship).

## Part B: GitHub variables (once)

In GitHub: https://github.com/shauncarlson79/macc-judge-recruiting/settings/variables/actions → **New repository
variable**, one for each:

| Name | Value |
|---|---|
| `PROD_SCRIPT_ID` | Script ID of **MACC Judge Hub** |
| `PROD_DEPLOYMENT_ID` | Its Deployment ID |
| `PROD_WEBAPP_URL` | Its Web app URL (used by the smoke test) |
| `STAGING_SCRIPT_ID` | Script ID of **MACC Judge Hub – STAGING** |
| `STAGING_DEPLOYMENT_ID` | Its Deployment ID |
| `STAGING_WEBAPP_URL` | Its Web app URL |

These are IDs, not passwords, so they're variables, not secrets.

## Part C: The deploy credential (only after the RJRC approves)

Until this step is done, every Deploy run just shows "Deploy skipped" and changes nothing.

1. Open **Google Cloud Shell** at https://shell.cloud.google.com, signed in as MoorheadJudges@ncfca.org.
2. Run this, then open the link it prints, click **Allow**, and paste the code it shows back into Cloud Shell:

   ```bash
   npx --yes @google/clasp@3.4.1 login --no-localhost
   ```

   clasp is Google's Apps Script command-line tool. It runs only here, once, to sign in. It is not part of the app
   or CI.
3. Show the credential file and copy all of it:

   ```bash
   cat ~/.clasprc.json
   ```

4. In GitHub, go to https://github.com/shauncarlson79/macc-judge-recruiting/settings/secrets/actions → **New
   repository secret**. Name it `CLASPRC_JSON`, paste the file's contents, and click **Add secret**.
5. Optional: delete the copy in Cloud Shell with `rm ~/.clasprc.json` (keep it if you'll deploy by hand, Part E).

**To revoke access at any time:** delete the `CLASPRC_JSON` secret, and remove "clasp" at
https://myaccount.google.com/permissions (signed in as MoorheadJudges@ncfca.org).

## Part D: Deploying

- **Production:** merge an approved PR to `main`. Watch it under the repo's **Actions** tab → **Deploy**.
- **Order for every change:** staging first, try it with the sample data, then production.
- **Staging (to preview a change first):** **Actions** → **Deploy** → **Run workflow** → pick the branch → **Run
  workflow**. Manual runs always deploy to staging. Then open the staging web app URL.

Each run first checks that all three variables for its target are set (it stops instead of falling back to the other
environment), then checks, tests, and lints the code, deploys, and confirms the public page loads.

## Part E: Deploying by hand (before the secret is approved)

From Google Cloud Shell, after Part C steps 1–2:

```bash
git clone https://github.com/shauncarlson79/macc-judge-recruiting.git
```

```bash
cd macc-judge-recruiting
```

```bash
SCRIPT_ID=PASTE_SCRIPT_ID DEPLOYMENT_ID=PASTE_DEPLOYMENT_ID npm run deploy -- --description "manual"
```

The repo is private, so `git clone` will ask you to sign in to GitHub (use a personal access token as the password,
or run `gh auth login` first).

## Part F: Rolling back

- **Quickest:** in the Apps Script editor for the project, go to **Deploy → Manage deployments**, click the pencil,
  choose the previous **Version**, and click **Deploy**. The link stays the same.
- **Or:** revert the PR in GitHub. Merging the revert deploys the previous code.

## Troubleshooting

| Message in the Deploy log | What to do |
|---|---|
| `Deploy skipped` | The `CLASPRC_JSON` secret isn't set (Part C). |
| `Getting an access token failed` | The login expired or was revoked. Redo Part C and replace the secret. |
| `Getting an access token failed (HTTP 400): reauth related error (invalid_rapt)` (hand deploy) | Google wants MoorheadJudges@ncfca.org to sign in again. In Cloud Shell run, one at a time: `npx --yes @google/clasp@3.4.1 logout`, then `npx --yes @google/clasp@3.4.1 login --no-localhost` (choose MoorheadJudges@ncfca.org), then `ls -l ~/.clasprc.json && npx --yes @google/clasp@3.4.1 show-authorized-user` (the time should be just now and the account MoorheadJudges@ncfca.org). Then run the deploy line again. Logging in again without `logout` first doesn't fix it. |
| `User has not enabled the Apps Script API` | Turn it on (Part A, step 1) for MoorheadJudges@ncfca.org. |
| `Missing or invalid GitHub variable(s): ...` | The named variable from Part B is missing, misspelled, or not in the expected format. |
| `Production deploys only run from main.` | Production only deploys when a PR merges. Use a manual run for staging. |
| No sign-in code arrives | Check `MAIL_MODE` = `live` in Script Properties, that your Roster row has `active` = `TRUE`, and your spam folder. Codes are limited to 3 per email per 15 minutes. |
| `setup() is locked` | Add the `ALLOW_SETUP` = `yes` Script Property, then run `setup` again (Part A). |
| The web app says authorization is required | Run `health` once in that project's Apps Script editor and click **Allow** (Part A, last paragraph). |
| `Uploading code failed (HTTP 403)` or `(HTTP 404)` | The Script ID is wrong, or the login belongs to a different account. |
| Smoke test fails | Open the web app URL yourself. If it asks for sign-in, check **Who has access: Anyone** (Part A, step 4.3). |
