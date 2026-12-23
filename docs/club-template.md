# The club template: the easy way to set up a new club

A new club makes its own copy of one template sheet, answers a short setup screen, and puts the hub online. Nobody on
the club's side needs Cloud Shell, commands or IDs. Plan on about 15 minutes, on a computer (the sheet's Judge Hub
menu doesn't show in the phone apps).

Each club's copy is its own: its own Google account, sheet and data. Copies don't update by themselves. The person who
looks after the template updates each copy from Cloud Shell (see [Updating a club's copy](#updating-a-clubs-copy)).

The older way, two standalone Apps Script projects set up from Cloud Shell, is in [`new-club.md`](new-club.md). It still
works, and the original club's hub uses it.

## For the club

### What you need

- A **Google account for the club**, for example a shared judges inbox. The hub runs as this account and sends sign-in
  codes from it, so members see its address. Use it for every step below.
- The template link from the person who gave you the hub.
- A computer with a web browser.

### Step 1. Make your copy

1. Signed in as the club account, open the template link. It shows a **Make a copy** button.
2. Click **Make a copy**. Your copy opens, with a **Start here** tab and a **Judge Hub** menu at the top. (The menu can
   take a few seconds to show. If it doesn't, reload the page.)

### Step 2. Set up the hub

1. Click **Judge Hub → Set up this hub**.
2. Google asks for permission the first time: click **Continue**, choose the club account, and click **Allow**. If you
   see "Google hasn't verified this app", click **Advanced**, then **Go to ... (unsafe)**: it's your own copy.
3. Click **Judge Hub → Set up this hub** again. Answer the four steps: your club, your tournament, the recruitment
   lead, and your name (you become the first admin). Then click **Set up the hub**.

Setup builds the hub's tabs, saves your settings, makes you an admin, sets your time zone, and turns on the daily judge
check (each morning, 5 to 6 AM). You can change every answer later in the hub's **Admin home → Settings**.

### Step 3. Put the hub online

1. Click **Extensions → Apps Script**.
2. Click **Deploy → New deployment**. Check it says **Web app** (if not, click the gear next to **Select type** and
   pick **Web app**).
3. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Click **Deploy**, and **Authorize access** if
   Google asks. Click **Copy** under **Web app URL**.
4. Back in the sheet, click **Judge Hub → Open the hub**, paste that address and click **Save** (only the first time;
   Google can't tell a copied sheet its own address). After that, the menu shows your hub's address: share it with
   your club. Pasted the wrong one? Click **Change address**.

### Step 4. Sign in and add your club

1. Open the hub, tap **Recruiter sign-in**, and type your email. Enter the code from your email (check spam).
2. Add your families from **Admin home → Club roster** (or **Import from a Google Sheet**).
3. Check **Admin home → Settings** once: the scripts and printables start with neutral examples. The two starter
   milestones are already placed for your dates (30% about 40% of the way to the tournament, 90% a week before it).

### After an update

When the person who looks after your hub tells you it was updated, open your sheet and click
**Judge Hub → Update tabs (after an update)** once. If Google asks for permission again, click **Allow**. Nothing is
ever deleted.

## For the person who looks after the template

### Make the template (once)

1. Signed in to the Google account that will own the template, create a new Google Sheet named
   **Judge Hub (club template)**.
2. Click **Extensions → Apps Script**. Name the project **Judge Hub**. In **Project Settings → IDs**, copy the
   **Script ID**.
3. In Google Cloud Shell, with the code checked out and clasp signed in to that same account (Steps 1, 4 and 6 of
   [`new-club.md`](new-club.md)), upload the code without making a web app:

   ```bash
   cd ~/judge-hub && git pull && npm test && \
   SCRIPT_ID=TEMPLATE_SCRIPT_ID npm run deploy -- --upload-only
   ```

4. Reload the sheet. The **Judge Hub** menu appears and the **Start here** tab is added. Delete the empty **Sheet1**
   tab. Don't run setup in the template itself.
5. Click **Share**, set **General access** to **Anyone with the link: Viewer**, and copy the link. Change the end of the
   link from `/edit...` to `/copy`. That's the link to give clubs: it opens straight to **Make a copy**.

To keep the template current, run the upload block again after each update. New copies get the new code; existing
copies don't.

### Updating a club's copy

Each copy has its own Script ID (in its Apps Script project, **Project Settings → IDs**) and Deployment ID
(**Deploy → Manage deployments**). Keep both for each club in your private notes.

1. In Cloud Shell, sign clasp in as **the club's Google account**, so the hub keeps running as the club:
   `npx --yes @google/clasp@3.4.1 logout`, then `npx --yes @google/clasp@3.4.1 login --no-localhost`.
2. Deploy the update to that copy:

   ```bash
   cd ~/judge-hub && git pull && npm test && \
   SCRIPT_ID=CLUB_SCRIPT_ID DEPLOYMENT_ID=CLUB_DEPLOYMENT_ID npm run deploy -- --description "update"
   ```

3. Ask the club to click **Judge Hub → Update tabs** once (it's owner only), and **Allow** if Google asks. Their web
   address stays the same.
4. To check which version a copy runs, look at the bottom of any hub page: it shows **Version** with the number from
   `package.json` (the GitHub release of the same number).

The time zone line in `src/appsscript.json` doesn't need changing for template copies: the hub uses the time zone saved
by the setup screen.
