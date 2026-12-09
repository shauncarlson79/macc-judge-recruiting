# Architecture

How the MACC Judge Recruiting Hub is built and why. Status: PR 0b ships the skeleton; features arrive by phase
(`docs/HANDOFF.md` §5). Plan and mockups: https://claude.ai/artifact/35efm6HxfUFb5royVD1XqZ

## 1. The pieces

| Piece | What it is | Notes |
|---|---|---|
| Web app | Google Apps Script (V8), served with `HtmlService` | Deployed as **Execute as: Me** (MoorheadJudges@ncfca.org), **Who has access: Anyone**. No one sees Google's authorization or "unverified app" screens. |
| Datastore | The private "MACC Moorhead Recruiting Tracker" Google Sheet | Owned by MoorheadJudges@ncfca.org and shared with no one else. Its ID lives only in Script Properties (`TRACKER_ID`). |
| Front end | One HTML page with plain CSS and JavaScript | No framework or build step. Talks to the server only through `google.script.run`. |
| Shared logic | `src/shared/*.js` | Pure functions (goals, pace, matching rules) that run in both Apps Script and Node, so they are unit-tested locally. |
| Tooling | Node 22 scripts in `scripts/`, tests in `test/` | No dependencies. `scripts/deploy.mjs` deploys through the Apps Script API. |
| CI | `.github/workflows/ci.yml` | Build check, tests, lint, dependency audit, and gitleaks secret scan on every PR. |
| Code review bot | `.github/workflows/gemini-review.yml` | Reviews **code diffs only**. The repo never contains judge or roster data (see `docs/no-ai-policy.md`). |

## 2. Environments

| Environment | Apps Script project | Sheet | Who uses it |
|---|---|---|---|
| Production | "MACC Judge Hub" | MACC Moorhead Recruiting Tracker (real data) | Everyone |
| Staging | "MACC Judge Hub – STAGING" | MACC Tracker – STAGING (synthetic data only) | The Owner, to preview changes |

The same code runs in both. Each project's Script Properties point it at its own sheet. Deploy steps are in
`docs/deploy.md`.

## 3. Who can do what

| Role | How they get in | Can |
|---|---|---|
| Public | Opens the link | See club totals, goals, milestones, how to sign up as a judge, contacts, and resources. Never names. |
| Student | Email code (often through a parent's email) | Log invites, see their own hub, scripts, templates, charts, and the members-only leaderboard. |
| Parent | Email code | Everything a student can, plus acting for any student in their family. |
| Admin (Owner) | Email code | Settings, goals, lookups, roster, template library, NCFCA import, match review, and the audit log. |

Roles and family links live in the Roster tab. **Every server function checks the session and role on the server.**
Hiding something in the UI is never the only control.

## 4. Sign-in flow (Phase 1)

1. The person enters their email. If it's on the Roster, the server makes a random 6-digit code, stores only its
   SHA-256 hash in `CacheService` for 10 minutes, and emails the code with `MailApp` from MoorheadJudges@ncfca.org.
   Unknown emails get the same "check your email" message, so nobody can probe who is on the roster. Email is sent
   only when the `MAIL_MODE` Script Property is `live`. Limits: 3 codes per email per 15 minutes, and 100 emails sent
   per hour overall. Unknown emails never count toward the hourly limit. The email is sent after the lock is released;
   if Gmail fails, the earlier code stays valid and the answer is the same as for any other email.
   Only valid members sign in: an active row with an `id` and a role of exactly `admin`, `parent`, or `student`.
2. The person enters the code. After 5 wrong tries the code is thrown away. A code works once.
3. On success the server creates a random session token, stores its hash with an expiry 30 days out in the Sessions
   tab, and returns the token. The browser keeps it in `localStorage`.
4. Every later call sends the token. The server looks up the hash, checks the expiry and role, and records who acted.
5. A parent picks "who's recruiting today." Entries record both **entered by** (the signed-in person) and
   **credited to** (the student). Who may act for whom (`src/shared/access.js`): an admin for any active student, a
   parent for the active students in their family, a student only for themselves. Anything else gets nobody.
6. Browser-callable functions are `doGet`, `health`, `setup` (locked by `ALLOW_SETUP`), `requestCode`, `verifyCode`,
   `whoAmI`, `signOut`, `publicStats` (totals only, no sign-in), `judgesData`, `judgeSave`, `judgeRemove`, `judgesAssign` (admins only), and `hubData`,
   `logInvite`, `updateInvite` (only for people you may act for), plus the later calls described below (roster, orgs,
   club progress, and `settingsData`/`settingsSave`, admins only). `test/schema.test.js` fails if another one appears, so each addition gets a security review.
   They return `{ ok, ... }` and turn unexpected errors into a plain message with no internal detail.

### Sign-in screens

One question per screen: email → 6-digit code → "who's recruiting today?" (skipped when you can only act for yourself)
→ welcome. The session token and the chosen person are kept in the browser's `localStorage` for 30 days; if storage is
blocked, sign-in still works but isn't remembered. The phone back button moves between steps through
`google.script.history`. Text is always set with `textContent`, never as HTML. Each server call disables its buttons
while it runs, and answers to an older request are ignored. In `npm run dev`, a fake `google.script.run` with made-up
people stands in for the server (any email; code `123456`).

### Public progress (Phase 1c)

`publicStats` builds the public numbers from `Config`, `Milestones`, and `Snapshots` (`src/shared/stats.js`): slots
filled (the latest day's count), the optional judge count, need and target, days until the tournament starts, each
milestone as met, upcoming, or missed (judged by the count on the milestone's date), and the burn-up series with its pace
line (recruiting start → each milestone → the need on the first tournament day). It returns totals and dates only and is
cached for 5 minutes. Rows with a bad date or count are skipped, so a typo in the sheet can't break the public page.

Registered judges (`src/server/admin-judges.js`, rules in `src/shared/judges.js`) replace the old daily slot-count
entry: admins enter each NCFCA sign-up with who referred them. Every change writes today's Snapshots row from the list's
totals, keeps one `manual` Matches row per judge, marks the referrer's matching invite Registered, adds an AuditLog row
without names or contact details, and clears the public and board caches.

### Public page screens (Phase 1c)

The public page leads with slots filled out of the need (a bar marked at the need, with the club target as its end),
days until the tournament, how far ahead of or behind the pace line the club is, and the judge count once the admin
enters one. Below that: the burn-up chart (filled area for slots filled, dashed pace line, milestone dots, lines at the
need and target, a "Today" marker), a "Show the numbers" table with the same values, and the milestone list (met, coming
up, missed, each with an icon and words, never color alone). The chart is inline SVG drawn at the screen's width; a
crosshair readout follows the pointer, or the arrow keys when the chart has focus. Chart colors are tokens checked with a
color-blind-safety validator in light and dark. The last numbers seen are kept in `localStorage` and shown at once on
the next visit, then refreshed from `publicStats`. Admins see a Registered judges section on their Admin home. In
`npm run dev`, `admin@example.com` is an admin, the counts are made up, and `?empty` shows the page before any count.

### Recruiter hub and invites (Phase 1d)

`hubData`, `logInvite`, and `updateInvite` all start with the session and `Access.canActFor`: an admin for any student, a
parent for their family's students, a student for themselves. `hubData` returns the wizard's lookups, the student's goals
(`Goals.computeGoals`, using the admin's average slots per judge or the NCFCA-based default), their invites with stage and
last contact, the next step (send the sign-up link to anyone who said yes, follow up with asks over 7 days old, or ask
someone new), and the club total. `logInvite` checks the entry (`src/shared/invites.js`), then, under the lock, warns if the
club already invited the same person (same full name, email, or phone), giving only the date, never who; the recruiter can
confirm and save anyway. It writes one Invites row (one ask) and one Contacts row (the first contact), with `credited_to_id`
(the student) and `entered_by_id` (the signed-in person). `updateInvite` changes the status and/or adds a follow-up contact;
follow-ups never add asks, and an invite credited to someone else reads as not found. Contact details are returned only
to people allowed to act for that student and never go in the AuditLog.

The "Log an invite" screens (from the welcome screen) ask one question per step: who (first and last name; email and
phone optional), how you know them and the judge type, how you asked plus the date and where it stands (Asked by
default), then a check-and-save screen with "credit this invite to" (shown only to people who can act for others) and an
optional note. Choices are native radio buttons styled as large chips. Answers are kept when going back (in-app or the
phone's back button), and "Log another" keeps the method and date. A duplicate shows the warning with "Log it anyway" or
"Don't log it". In `npm run dev`, Grace Hopper is already invited, to try the warning.

The welcome screen is the student's hub: a "next step" card (log a first invite, send the sign-up link to people who said
yes, follow up with asks over a week old, or ask someone new), tiles for asks vs. goal, "said yes" (self-reported until
the NCFCA import) vs. the judges goal, and club slots, then "Said yes", "Asked, not signed up yet", and a folded
"Declined" list. Tapping a person shows their details and lets the recruiter change where things stand and/or log a
follow-up (method, date, short note) in one save. The hub refreshes in the background each time it's shown without
disabling buttons, and drops an answer for a student who is no longer selected.

### Roster admin (Phase 1f)

`rosterData` and `rosterSave` (`src/server/admin.js`) are admins only, checked on the server. `rosterData` returns active
families and every person (inactive ones too, so they can be turned back on) with their email. `rosterSave` adds or
changes one person, checked by `src/shared/roster.js` again under the lock: first name and last initial, a role (admin,
parent, or student), an email for parents and admins (students may have none), an email no other active person uses, and
a family (pick one or name a new one; admins need none). People are never deleted, only made inactive, which signs them
out on their next action because every call checks the roster. An admin can't make themselves inactive or change their
own role, and the last active admin (who can sign in) can't be removed. Changing someone's email or making them inactive
also ends their existing sign-ins (`Auth.revokeSessions`; an admin editing themselves keeps the current one), and the
admin is checked again under the lock. Each save writes an AuditLog row naming only the fields changed.

### Organization tracker (Phase 2A)

`orgData` and `orgSave` (`src/server/orgs.js`, rules in `src/shared/orgs.js`) let families track the churches,
businesses, schools, and groups they contact, so no place is asked twice. Everyone signed in sees every organization
with its category, public contact, status (Open, Claimed, Contacted, Will share, Declined; a fixed list for now), and
who it's claimed for ("Sam E."). Claims always go to an active student, and anyone in that student's family (and
admins) may change it. History stays private per family: notes are shown only to that family and admins and are cleared
when the organization is released or reassigned to another family, and each family sees only the contacts its own
members logged (admins see all). `orgSave` re-checks the caller's sign-in and roster row under the lock, then does one
change: add (claimed for a student the person may act for;
a name matching one already listed, ignoring case, punctuation, and words like "the" or "church", is refused with
"already on the list"), claim an open one, set status, save notes, log a contact (which moves Claimed to Contacted),
release (back to Open), or reassign (admins only). Status, notes, contacts, and release need a claimed organization,
and a claim is refused unless the organization is Open, so a claim never overwrites a decision. Organization contacts don't count as invites. AuditLog rows name
the action only.

### Club progress (Phase 2B)

`clubBoard` (`src/server/board.js`, rules in `src/shared/board.js`) is for signed-in members. It returns student and
family standings two ways, by asks and by "said yes" (self-reported until the NCFCA import), with ties sharing a place;
club asks per week (Monday to Sunday, Central time) from `recruiting_start` to today; and the club funnel (Asked,
Interested, Said yes, Registered, Declined). Only active students count, and invites whose judge type doesn't count
toward the goal are left out, as on the hub. Names are first and last name ("First L." if none is saved), and family names come from the
Families tab; nothing about the people invited is returned. The club-wide part is cached for 5 minutes. Each viewer gets
every student and every family (Owner, Dec 9 2026), with their own students and family flagged `you` (admins, who can
act for every student, get none flagged).

The **Club progress** screen (a button on the hub) shows the standings with a "Rank by" choice (asks or said yes), the
viewer's own rows outlined and marked "(you)", admins' **Everyone's asks and slots** table (closed until tapped open), a bar chart of club asks per week with the numbers in a list, and the
funnel. The chart is drawn as SVG from text and numbers only (no HTML from data).

### Admin settings and lists (Phase 2C)

`settingsData` and `settingsSave` (`src/server/admin-settings.js`, Tier 2; rules in `src/shared/settings.js`) are admins
only, checked on the server and again under the lock. Admins change 13 settings (tournament name, dates and venue, slot
need and target, average slots per judge, ask multiplier, per-student overrides, recruiting start, judge sign-up link,
contact email); `timezone` and `session_days` stay sheet-only (Owner's choice). Each value is checked with the same
rules the app reads it with (`Schema.parseConfig`), plus the date order (the tournament ends on or after it starts, and
recruiting starts before it). Milestones take a real date, a whole percent (stored as a fraction) and a short label.
The five pick lists (judge types, relationships, contact methods, statuses, org categories) take add, rename, move up or
down, and retire or restore. A new item's id comes from its name and never changes. Judge types have "counts toward the
goal"; a new status picks its funnel stage, and a status's stage never changes. Every list keeps one item in use, and
every funnel stage keeps one status in use. Nothing is deleted: retired items leave
the forms, and `hubData` and `orgData` send their names (`retired_labels`) so old invites and organizations still show
them. Each save writes an AuditLog row naming only the setting or item, and clears the cached settings,
public numbers and club board.

The **Settings** screen (a button on the hub, admins only) lists the settings, the milestones and one list at a time
(picked with chips), with up and down buttons per item. Each row opens a small form with just the fields that apply;
the server answers every save with the whole updated screen.

### Template library and your own copies (Phase 2D)

`libraryData` and `librarySave` (`src/server/admin-library.js`, Tier 2; rules in `src/shared/library.js`) are admins
only, checked on the server and again under the lock. Admins add, edit, move, and retire the Guide's scripts (kind,
title, email subject, formatted text) and links (title, https link, category, members or public). Until a tab has
rows, the Guide shows the club's starter rows (`src/shared/guide-library.js`); the first save to a tab copies every
starter row into it, so nothing disappears. A change to a script's words bumps its `version`. Each save writes an
AuditLog row naming only the row changed.

`myScriptSave` (`src/server/content.js`) saves the signed-in person's own version of a script (Owner's choice: the
person signed in, whoever they recruit for), or with `null` goes back to the club's version (the row is blanked).
`memberContent` returns that person's versions as `mine`, each flagged `outdated` when the club's version is newer than
the one it was saved from. Nobody can read or write another person's versions.

Formatting is kept to p, br, b, i, u, ul, ol, li, h4, and https links: `Library.cleanHtml` strips everything else on
the server before anything is saved, and the browser still rebuilds only those tags when it shows the text.

The **Scripts & links library** screen (a button on the hub, admins only) lists the scripts and links with up and down
buttons; a note says when a list is still the starters. Each row opens a form: kind, title, email subject and the text
for a script (an editable box filled with the same rebuilt nodes the Guide shows; Ctrl+B, I and U for formatting; on save
the browser writes its parsed contents out as flat paragraphs, lists and headings, and drops blank spacer lines), or
title, link, category and who can see it for a link, plus In use / Retired. The server cleans the text on save.

Both editor boxes (the library's and "My copy") have a small toolbar: bold, italic, underline, bulleted and numbered
lists, and a link (it must start with https://). In the members' Guide, each script has **Make it my own** (or **Edit
my version**): the person's own version then shows and copies in place of the club's, marked "Your version", and
flagged when the club changed its version since. The edit screen shows the club's version for comparison, and "Use the
club's version again" (two taps) deletes the person's version.

### Practice (Phase 2E-1)

Each script in the members' Guide has a **Practice** button (Owner's choice: no new wording, only the club's own
scripts). It uses the person's own version when they have one. The drill shows one line at a time (the same lines Copy
gives: one per paragraph, bullet, or heading): say it, **Hide the line**, say it from memory, **Show the line** to
check, then **Next line**; the last line offers **Start over**. A read-aloud timer shows the whole script, counts up,
and says how long the reading took, next to a rough target at 150 words a minute. It all runs in the browser: no server
call, nothing saved, and the timer stops whenever the screen is left. Back from the browser reopens the Guide.

### Printable Guide (Phase 2E-2)

**Print scripts and links** at the top of the members' Guide opens a print screen built from the Guide already loaded
(no server call). Every script in use prints, with the person's own version in place of the club's (marked "your
version"), then the links with their addresses written out so they can be typed in from paper. Tick boxes (all ticked
to start) leave sections out. On paper (`@media print`) only the scripts and links show, black on white in either
theme, and links inside a script print their address after the words. **Print** opens the browser's print dialog; if
the page blocks it, a note points to the browser's Print or Share menu. Back from the browser reopens the Guide.

### Big screen (Phase 2E-3)

**Big screen** on the Club progress screen (signed-in members only) shows club progress in large type for a meeting TV,
filling the window and refreshing every 5 minutes while open. Two separate measures, never shown as a comparison:
**Asks** (people a student asked) and **Slots** (judge slots filled by NCFCA sign-ups matched to that student's
invites: `RegisteredJudges.slots` through `Matches.credited_to_id`, each judge counted once; `src/shared/board.js`).
Until the first import, slots show "–" and the lists rank by asks.

- Members: tiles (slots filled in all, club asks, slots from judges we asked, days to go), the top 10 students and top 5
  families, ranked by slots or asks.
- Admins: a control bar (it fades after a few seconds) to show **Progress** (slots filled, progress bar, days left,
  pace, chart, milestones), the **Leaderboard** (every active student: `clubBoard(token)` returns the
  whole list to every signed-in member; this view is admins only; top 3 highlighted; a long list scrolls slowly), or **Take turns** (every 30 seconds).
- Students with no asks yet are never named on the screen; they're counted on one line. **Full screen** uses the
  browser's full-screen mode where the page allows it. Close or Back returns to Club progress.

## 5. Speed

Apps Script calls take about half a second to a second, so the app:

- loads the page shell once and fetches everything for the current view in **one** call,
- caches public totals in `CacheService` for 5 minutes,
- reads whole ranges with one `getValues()` and writes with `LockService` held, so two people never collide,
- updates the screen right away when someone saves, then confirms in the background, and
- paints the last-known data from `localStorage` immediately on return visits.

## 6. Security basics

- Output is escaped. HTML scriptlets use `<?= ?>`, and the lint rule `unescaped-scriptlet` blocks `<?!= ?>`.
- Rich text from the script and template editors is cleaned on the server against an allowlist (`b`, `i`, `u`, `p`,
  `br`, `ul`, `ol`, `li`, `a[href=https:]`, `h3`, `h4`) before it's saved.
- App code never logs (lint rule `no-logging`), so logs can't capture personal data.
- The app makes no outbound network calls. The no-AI guard test fails CI if `UrlFetchApp`, `fetch`, an AI service,
  an unapproved host, or a spreadsheet ID appears in app code.
- OAuth scopes are limited to Sheets and sending email; `scripts/check.mjs` rejects any other scope.

## 7. Code layout

```
src/
  appsscript.json     Apps Script manifest (Tier 2)
  server/             Server code (Apps Script globals): entry points, auth, data access
  shared/             Pure logic used by server and tests (goals.js, ...)
  client/             HTML pages and their CSS and JS
scripts/              check, lint, and local preview (npm run dev)
test/                 Node tests, including the no-AI guard
docs/                 This file, data model, no-AI policy, deploy steps
```

**Writing code that runs in both places:** Apps Script puts every file in one global scope. Each shared module is
one `var Name = (function () { ... })();` and ends with
`if (typeof module !== 'undefined' && module.exports) module.exports = Name;` so Node tests can `require` it.
Avoid top-level `const`/`let` names that could clash between files.

## 8. Commands

| Command | What it does |
|---|---|
| `npm run check` | Syntax-checks every JS file and validates the manifest (web app access, time zone, scopes) |
| `npm test` | Unit tests plus the no-AI guard |
| `npm run lint` | Project rules: no logging, no eval, escaped HTML, no tabs or trailing spaces |
| `npm run dev` | Local preview at http://localhost:8080 with no Google services |
| `node scripts/ui-check.mjs [folder]` | With `npm run dev` running: walks the sign-in screens at 390 px and 1280 px in light and dark, checks for sideways scroll, small tap targets, and console errors, then the public numbers, chart readout, empty state, and the admin registered judges screens, and saves screenshots (needs Playwright on the machine; not run in CI) |
| `npm run deploy` | Used by the Deploy workflow (and by hand from Cloud Shell); see `docs/deploy.md`. AI tools never run it. |
