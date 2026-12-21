# Setting up the Judge Hub for a new club

> **Easier way:** most clubs should use the club template instead: make a copy of one sheet, answer a short setup
> screen, and deploy once, with no Cloud Shell. See [`club-template.md`](club-template.md). This guide is the older,
> manual way.

This guide sets up your own copy of the Judge Hub from scratch and shows how to update it later. Follow it in order.
Every command is meant to be copied and pasted exactly, except words in CAPITALS, which you replace with your own
values.

Each club runs its own copy: its own Google account, its own tracker sheets and its own Apps Script projects. Nothing
is shared between clubs. The app assumes an NCFCA club (its wording, judge rules and links are NCFCA's).

You'll set up two copies of the app:

- **Production**: the one your members use.
- **Staging**: a test copy with made-up data. Try every update there first.

Plan on about an hour.

## What you need

- A **Google account for the club**, for example a shared judges inbox. The app runs as this account and sends
  sign-in codes from it, so members see its address. Use this account for every step below.
- A computer with a web browser. You don't need to install anything: commands run in **Google Cloud Shell**, a
  free terminal in the browser.
- No GitHub account. The code is public.

## Step 1. Turn on the Apps Script API

1. Signed in as the club account, open https://script.google.com/home/usersettings.
2. Click **Google Apps Script API**, then turn its switch **On**.

## Step 2. Create the two tracker sheets

1. Open https://sheets.new to make a blank Google Sheet. Name it **YOURCLUB Tracker**.
2. Click **File → Settings**. Set **Time zone** to your club's time zone, then **Save settings**.
3. Copy the sheet's ID: the long part of its address between `/d/` and `/edit`. Keep it somewhere private.
4. Do it again for a second sheet named **YOURCLUB Tracker – STAGING**.

Never paste a sheet ID into GitHub, an AI chat or an email. It only goes in Script Properties (Step 3).

## Step 3. Create the two Apps Script projects

Do this once for production and once for staging.

1. Open https://script.google.com and click **New project**. Click **Untitled project** and name it
   **YOURCLUB Judge Hub** (or **YOURCLUB Judge Hub – STAGING**).
2. Click **Project Settings** (the gear on the left).
   1. Under **IDs**, click **Copy** next to the **Script ID**. (It's only here, not in the deploy box.)
   2. Under **Script Properties**, click **Add script property** and add these two:

      | Property | Value |
      | --- | --- |
      | `TRACKER_ID` | That copy's sheet ID from Step 2 (production sheet for production, staging sheet for staging) |
      | `MAIL_MODE` | `live` |

      Without `MAIL_MODE` = `live`, the app never emails sign-in codes.
   3. Click **Save script properties**.
3. Click **Deploy → New deployment**. Click the gear next to **Select type** and choose **Web app**. Set:
   - **Execute as:** Me
   - **Who has access:** Anyone

   Click **Deploy**. If Google asks you to authorize, click through and **Allow**.
4. Copy the **Deployment ID** and the **Web app URL**. The URL is the link your members will use. It never changes.

You now have, for each copy: a Script ID, a Deployment ID and a Web app URL. These aren't passwords.

## Step 4. Open Cloud Shell and get the code

1. Signed in as the club account, open https://shell.cloud.google.com. The first time, click **Continue**, then
   **Authorize**. Wait for the `$` prompt in the terminal, the dark panel at the bottom. Paste each command there.
2. Get the code:

   ```bash
   git clone https://github.com/shauncarlson79/macc-judge-recruiting.git judge-hub
   ```

   ```bash
   cd ~/judge-hub
   ```

3. Check Node.js. The app needs version 22 or newer:

   ```bash
   node --version
   ```

   If it shows a number below 22, run these two lines, then check again:

   ```bash
   nvm install 22
   ```

   ```bash
   nvm use 22
   ```

4. Run the tests. The last lines should say `fail 0`:

   ```bash
   npm test
   ```

## Step 5. Save your IDs in Cloud Shell

So you don't have to retype the IDs, save them in a small file in Cloud Shell. Replace the four values in CAPITALS and
your time zone, then paste the whole block:

```bash
echo 'export PROD_SCRIPT_ID=PRODUCTION_SCRIPT_ID' > ~/hub-ids.sh
echo 'export PROD_DEPLOYMENT_ID=PRODUCTION_DEPLOYMENT_ID' >> ~/hub-ids.sh
echo 'export STAGING_SCRIPT_ID=STAGING_SCRIPT_ID' >> ~/hub-ids.sh
echo 'export STAGING_DEPLOYMENT_ID=STAGING_DEPLOYMENT_ID' >> ~/hub-ids.sh
echo 'export HUB_TIME_ZONE=America/Chicago' >> ~/hub-ids.sh
```

Check it: `cat ~/hub-ids.sh` should show exactly five `export` lines with your IDs.

For the time zone, use the same name you picked for the sheets: `America/New_York` (Eastern), `America/Chicago`
(Central), `America/Denver` (Mountain), `America/Phoenix` (Arizona), `America/Los_Angeles` (Pacific),
`America/Anchorage` (Alaska) or `Pacific/Honolulu` (Hawaii).

## Step 6. Sign Cloud Shell in to Apps Script

```bash
npx --yes @google/clasp@3.4.1 login --no-localhost
```

Open the long link it prints, choose the club account, click **Continue**, and leave every box ticked. Google then
opens a page that says **This site can't be reached** (localhost). That's expected: copy that page's **whole address**
from the address bar, paste it into Cloud Shell and press Enter. Cloud Shell should say `You are logged in as ...`.
clasp is Google's Apps Script tool. It saves a sign-in file (`~/.clasprc.json`) that the deploy uses. Never share that
file.

## Step 7. Deploy the code

Deploy to staging first. Paste this whole block:

```bash
cd ~/judge-hub && source ~/hub-ids.sh && \
sed -i "s#\"timeZone\": \"[^\"]*\"#\"timeZone\": \"$HUB_TIME_ZONE\"#" src/appsscript.json && \
SCRIPT_ID=$STAGING_SCRIPT_ID DEPLOYMENT_ID=$STAGING_DEPLOYMENT_ID npm run deploy -- --description "first deploy"
```

The middle line sets the app's time zone to yours. Then do the same for production:

```bash
cd ~/judge-hub && source ~/hub-ids.sh && \
sed -i "s#\"timeZone\": \"[^\"]*\"#\"timeZone\": \"$HUB_TIME_ZONE\"#" src/appsscript.json && \
SCRIPT_ID=$PROD_SCRIPT_ID DEPLOYMENT_ID=$PROD_DEPLOYMENT_ID npm run deploy -- --description "first deploy"
```

## Step 8. Allow permissions and build the tracker tabs

Do this in each Apps Script project, staging first.

1. Open the project at https://script.google.com. **Reload the page (F5)** if you already had it open: until you do,
   it still shows the empty starter `Code.gs` instead of the hub's files.
2. **Allow permissions:** in the file list, open **server/main.gs**. In the function menu at the top, pick `health`
   and click **Run**. Click through the permission screens and **Allow**.
3. **Unlock setup:** in **Project Settings → Script Properties**, add `ALLOW_SETUP` with the value `yes` and save.
4. **Build the tabs:** go back to the editor and open **server/schema.gs** (not shared/schema.gs: the function menu
   only lists the open file's functions). Pick `setup` and click **Run**. It creates every tab and fills in starter
   settings and lists. It removes `ALLOW_SETUP` when it finishes.
5. **Delete the empty Sheet1 tab:** open that copy's tracker sheet. At the bottom, right-click the **Sheet1** tab, click
   **Delete**, then **OK**. The hub doesn't use it.
6. **Set the time zone** (skip this if your club is on Central time): open that copy's tracker sheet, go to the
   **Config** tab, find the row whose `key` is `timezone`, and change its `value` to the same name you used in Step 5
   (for example `America/New_York`). The app may take up to 5 minutes to notice.

`setup` never deletes or overwrites anything, so it's safe to run again later.

The time zone is set in three places, and all three must match: the sheet (Step 2), the app's code (`HUB_TIME_ZONE`
in Step 5, used by every deploy), and the Config tab (part 6 above).

## Step 9. Add yourself as the first admin

1. Open the tracker sheet and go to the **Roster** tab.
2. Add one row with:

   | Column | Value |
   | --- | --- |
   | `id` | A short id, for example `r-admin1` |
   | `email` | Your email |
   | `first_name` | Your first name |
   | `last_initial` | The first letter of your last name |
   | `role` | `admin` |
   | `family_id` | Leave blank |
   | `is_student` | `FALSE` |
   | `active` | `TRUE` |
   | `last_name` | Your last name |
   | `phone` | Leave blank |

3. Open the Web app URL, tap **Recruiter sign-in**, type your email, and enter the code from your email (check spam).

Add everyone else from **Admin home → Club roster**, not in the sheet.

## Step 10. Put in your club's details

Signed in as admin, open **Admin home → Settings**. Change every row under **Club and tournament**. Until you do, the
hub shows neutral starter values such as "Our club".

| Setting | What it changes |
| --- | --- |
| Club short name | The page title, the header, the sign-in email, the help page's quick start |
| Club full name | The sign-in email's last line |
| Recruitment lead name | The help page's sign-in help, and the scripts and emails |
| Recruitment lead email | The public "Questions?" line, the help page, the scripts and emails, and the sign-in email's reply-to |
| Recruitment lead phone | The sign-in help ("call or text"). Public. Leave blank to hide the phone line |
| Tournament name | The header, the big screen, the scripts and emails |
| First day, Last day | The header, the countdown, the pace line, the dates in the scripts and emails |
| Venue | The header and the scripts and emails. Type it as "Name, street, city": the part before the first comma is used as the short venue name |
| Judge slots needed, Club target (slots) | The public progress and every goal |
| Recruiting starts | The start of the charts |
| Tournament page link | The tournament links in the scripts and the Guide |
| Judge sign-up link | The "Sign up to judge" button and the sign-up links in the scripts and the Guide (your tournament's NCFCA "Judge Tournament" link) |

Leave the calculated settings (average slots per judge, judges and asks per student) blank unless you want to override
them.

Then check the rest of the starter content:

- **Milestones** (same screen): the examples "30% by Christmas" and "90% by tournament week" have dates. Change or
  retire them so they fall between your recruiting start and your tournament.
- **Scripts & emails:** the starter scripts fill in your club, tournament, venue, dates, lead and links from Settings.
  Read them once. To change wording, use **Admin home → Scripts & links library**.
- **Printables, graphics and videos** in the same library are NCFCA's shared files. Keep them, or retire them and add
  links to your own versions with **Add a link**.

## Step 11. Turn on the daily judge refresh (optional, recommended)

Each morning the hub can match registered judges to members' asks. In each Apps Script project:

1. Click **Triggers** (the clock on the left), then **Add Trigger** (bottom right).
2. Choose function `dailyRegisteredRefresh`, deployment **Head** (the default), event source **Time-driven**, type
   **Day timer**, time **5am to 6am**. Leave the failure notice at **Notify me daily**.
3. Click **Save** and **Allow** if asked. The trigger now shows in the list with **Last run** `-` until its first
   morning.

## Step 12. Check staging, then production

On the staging Web app URL, check that the header, the public page, the help page (**How to use the hub**), the
sign-in email and **Scripts & emails** show your club's names. Then do Steps 8 to 11 on production, if you haven't, and
share the production Web app URL with your members.

## Updating to a newer version (redeploying)

When the code gets updates, redeploy the same way: staging first, try it, then production. In Cloud Shell, paste:

```bash
cd ~/judge-hub && source ~/hub-ids.sh && \
git checkout -- src/appsscript.json && git pull && npm test && \
sed -i "s#\"timeZone\": \"[^\"]*\"#\"timeZone\": \"$HUB_TIME_ZONE\"#" src/appsscript.json && \
SCRIPT_ID=$STAGING_SCRIPT_ID DEPLOYMENT_ID=$STAGING_DEPLOYMENT_ID npm run deploy -- --description "update"
```

What it does: puts the time zone line back so `git pull` can fetch the new code, runs the tests (it stops if any
fail), sets your time zone again, and deploys. Open the staging URL and try it. Then production:

```bash
cd ~/judge-hub && source ~/hub-ids.sh && \
SCRIPT_ID=$PROD_SCRIPT_ID DEPLOYMENT_ID=$PROD_DEPLOYMENT_ID npm run deploy -- --description "update"
```

**If an update adds sheet columns** (its notes say "run setup"), after deploying run Step 8 parts 3 and 4 in each
project. Before running it on production, make a backup: open the tracker sheet, **File → Make a copy**.

**If an update changes permissions** (its notes say so), run `health` once in each project (Step 8 part 2).

The Web app URL stays the same after every update. Members just reload.

## Undoing an update

In the Apps Script project, click **Deploy → Manage deployments**, click the pencil, choose the previous **Version**,
and click **Deploy**. The link stays the same.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `Getting an access token failed (HTTP 400): reauth related error (invalid_rapt)` | Google wants you to sign in again. Run `npx --yes @google/clasp@3.4.1 logout`, then `npx --yes @google/clasp@3.4.1 login --no-localhost` (choose the club account), then run the deploy again. Logging in without logging out first doesn't fix it. |
| `User has not enabled the Apps Script API` | Do Step 1 with the club account. |
| `Creating a version failed: timed out after ...` | Google usually saved the version anyway. In the Apps Script project, click **Deploy → Manage deployments**, the pencil, pick the newest **Version**, and click **Deploy** (and **Authorize access** if asked). |
| Cloud Shell shows a `>` prompt and waits | A command wasn't finished. Press **Ctrl+C** and paste it again. |
| `Uploading code failed (HTTP 403)` or `(HTTP 404)` | The Script ID is wrong, or Cloud Shell is signed in to a different account. Check `~/hub-ids.sh` with `cat ~/hub-ids.sh`. |
| `git pull` says local changes would be overwritten | Run `git checkout -- .` then paste the update block again. |
| `setup() is locked` | Add `ALLOW_SETUP` = `yes` in Script Properties, then run `setup` again. |
| The web app says authorization is required | Run `health` once in that project and click **Allow** (Step 8 part 2). |
| The web app asks visitors to sign in to Google | In **Deploy → Manage deployments**, set **Who has access** to **Anyone**. |
| No sign-in code arrives | Check `MAIL_MODE` = `live` in Script Properties, that the person's Roster row has `active` = `TRUE`, and the spam folder. Codes are limited to 3 per email per 15 minutes. |
| New settings or columns don't save | An update added columns: run `setup` (Step 8 parts 3 and 4). |

## Optional: deploy automatically from GitHub

The steps above deploy by hand from Cloud Shell, which is all a club needs. To deploy automatically whenever code
merges, a club needs its own copy of the repository on GitHub and the setup in [`deploy.md`](deploy.md) Parts B and C.

## Repository files that still name the original club

These describe the original repository, not anything your members see: `README.md`, `SECURITY.md`, `docs/deploy.md`,
`docs/deploy-plan.md`, `docs/HANDOFF.md` and the governance files (`AGENTS.md`, `GOVERNANCE.md`, `.github/`). If you
keep your own copy of the repository, update them there.
