# Setting up the Judge Hub for another club

The hub is one app per club: each club runs its own copy, with its own Google account, its own tracker sheet and its
own Apps Script projects. Nothing is shared between clubs. This guide lists what a new club sets up and what it
changes so that its hub names its own club, tournament and recruitment lead. The step-by-step Google and deploy
mechanics are in [`deploy.md`](deploy.md); this guide points to them.

It assumes the club is an NCFCA club: the app's wording, judge rules and links are NCFCA's.

## 1. Accounts and copies

1. **A club Google account** (for example a shared judges inbox). The app runs as this account and sends sign-in
   codes from it, so recipients see its address. Use it for every Google step below.
2. **A copy of this repository** under the new club's GitHub account. Code changes and deploys happen from that copy.
3. **Two Google Sheets**: a production tracker and a staging tracker. Name them after your club (for example
   "LPSD Tracker" and "LPSD Tracker – STAGING"). The staging sheet only ever holds made-up test data.
4. **Two Apps Script projects**, production and staging, named after your club. Follow
   [`deploy.md` Part A](deploy.md#part-a-google-setup-once) with your own names: Script IDs, `TRACKER_ID`, the
   web-app deployment, the first `health` run to allow permissions, then `setup` to build the tabs.

## 2. Settings to change first

`setup` fills the Settings with MACC's values as examples. Sign in as the first admin (step 4), open **Admin home →
Settings**, and change every row under **Club and tournament**. Until you do, the hub shows MACC's.

| Setting | What it changes |
| --- | --- |
| Club short name | The page title, the header, the sign-in email's subject and sender name, the help page's quick start |
| Club full name | The sign-in email's last line |
| Recruitment lead name | The help page's sign-in help, and the scripts and emails |
| Recruitment lead email | The public "Questions?" line, the help page, the scripts and emails, and the sign-in email's reply-to |
| Recruitment lead phone | The sign-in help ("call or text"). Leave it blank to hide the phone line |
| Tournament name | The header, the big screen, the scripts and emails, and the Guide's tournament link |
| First day, Last day | The header, the countdown, the pace line, and the dates in the scripts and emails |
| Venue | The header and the scripts and emails. The part before the first comma is used as the short venue name ("Salem Church") |
| Judge slots needed, Club target (slots) | The public progress and every goal |
| Recruiting starts | The start of the charts |
| Tournament page link | The tournament links in the scripts and the Guide |
| Judge sign-up link | The "Sign up to judge" button, and the sign-up links in the scripts and the Guide |

Leave the calculated settings (average slots per judge, judges and asks per student) blank unless you want to
override them.

## 3. Other starter content to check

- **Milestones** (Settings → Milestones): the examples are "30% by Christmas" and "90% by tournament week" with MACC's
  dates. Change or retire them so they fall between your recruiting start and your tournament.
- **Scripts & emails and Guide links:** the starter scripts fill in your club, tournament, venue, dates, lead and
  links from Settings. Read them once in **Scripts & emails**; edit any wording in **Admin home → Scripts & links library**.
  The starter printables (flyers, handouts, graphics) and videos are the links MACC used; replace any your club
  doesn't use.
- **Time zone:** the app uses US Central time (`America/Chicago`), set in the sheet's Config tab (`timezone`) and in
  `src/appsscript.json`. A club in another time zone changes both to the same value (for example `America/Denver`).
  The `src/appsscript.json` change is a code change in your copy and needs a redeploy.

## 4. Sign-in and the first admin

Follow [`deploy.md`](deploy.md) "Turn on sign-in email and add yourself as the first admin": set `MAIL_MODE` = `live`
in Script Properties, add your own row to the Roster tab with `role` = `admin`, and sign in. Then add families,
students and parents from **Admin home → Club roster**.

## 5. Try it on staging, then production

Deploy to staging first ([`deploy.md` Part D/E](deploy.md#part-d-deploying)), sign in, check the header, the public
page, the help page (**How to use the hub**), the sign-in email and **Scripts & emails** for your club's names, then
deploy to production.

## 6. Repository files that still name MACC

These describe the original repository, not what your members see. Update them in your copy when convenient:
`README.md`, `SECURITY.md` (where to report problems), `docs/deploy.md` and `docs/deploy-plan.md` (account and sheet
names), and the repository's governance files (`AGENTS.md`, `GOVERNANCE.md`, `.github/`). The help page's pictures
come from the local preview's made-up people and show the MACC example names; retake them with
`scripts/help-shots.mjs` after changing the preview's settings in `scripts/dev.mjs` if you want your own names there.
