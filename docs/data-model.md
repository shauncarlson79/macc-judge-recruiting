# Data model

The tracker is one private Google Sheet with one tab per table. The app's `setup()` function (Phase 1) creates every
tab and header row, so nobody builds them by hand. **AI tools never read this sheet** (`docs/no-ai-policy.md`).

Conventions:

- The first row is the header; the app looks columns up by header name, so columns can be reordered safely.
- `id` columns hold a UUID from `Utilities.getUuid()`.
- `*_at` columns are UTC timestamps (ISO 8601). `*_date` columns are `YYYY-MM-DD` in America/Chicago.
- Lists that admins edit (judge types, statuses, and so on) live in lookup tabs, never in code, so they can be added,
  renamed, or retired without a code change. Retire an item with `active = FALSE` instead of deleting it, so history
  keeps its meaning.
- Every create, edit, and delete adds a row to `AuditLog`.
- The tab and column list lives in `src/shared/schema.js`; a test fails if this page and that file disagree.
- `setup()` (run by the Owner from the Apps Script editor) creates missing tabs, adds missing columns at the end,
  formats cells as plain text so dates stay as typed, and fills starter values only into empty tabs. It never
  deletes, renames, or reorders.
- Text that starts with `=`, `+`, `-`, or `@` is saved with a leading apostrophe so the sheet never treats it as a
  formula.
- Config values are checked when read. A bad value (for example, text in `slot_need`) falls back to the starter
  value, so one typo can't break the app.

## Settings and lookups (admin-editable)

Admins edit these in the app (Settings screen, `src/server/admin-settings.js`), except `timezone` and `session_days`, which stay sheet-only, and `Resources`, which admins edit in the template library (`src/server/admin-library.js`) with `ScriptLibrary`. List items and milestones are retired (`active` = `FALSE`), never deleted.

| Tab | Columns | Purpose |
|---|---|---|
| `Config` | `key`, `value`, `note` | One row per setting: tournament name and dates, `slot_need` (356), `slot_target` (380), `avg_slots_per_judge`, `ask_multiplier` (1.25), per-student overrides, recruiting start date, judge sign-up URL, contact email. |
| `Milestones` | `id`, `date`, `pct`, `label`, `active` | 30% by 2026-12-25 and 90% by 2027-01-25, measured against `slot_need`. |
| `JudgeTypes` | `id`, `label`, `counts_toward_goal`, `sort`, `active` | Community, Alumni competitor, Alumni parent, Current parent. |
| `Relationships` | `id`, `label`, `sort`, `active` | How the recruiter knows them: Family, Friend, Church, Neighbor, Teacher, Work, Other. |
| `ContactMethods` | `id`, `label`, `sort`, `active` | Phone, Text, Email, In person, Social. |
| `Statuses` | `id`, `label`, `stage`, `sort`, `active` | Funnel stage for an invite: `asked`, `interested`, `said_yes`, `registered`, `declined`. |
| `OrgCategories` | `id`, `label`, `sort`, `active` | Education, Clubs and organizations, Church and ministry, Government and media, Business, Financial. |
| `Resources` | `id`, `title`, `url`, `category`, `audience`, `sort`, `active` | Links in the members' Guide. `category` is `video`, `printable`, `ncfca`, or `link`; `url` must start with `https://`. `audience` is `public` or `members`. With no active rows, the Guide shows the club's starter links (`src/shared/guide-library.js`). |

## People and access

| Tab | Columns | Purpose |
|---|---|---|
| `Families` | `id`, `name`, `active` | One row per family. |
| `Roster` | `id`, `email`, `first_name`, `last_initial`, `role`, `family_id`, `is_student`, `active`, `last_name`, `phone` | Who may sign in. `role` is `admin`, `parent`, or `student`. Students without an email get a row with no email and are reached through a parent. Signed-in screens show first and last name (RFC #67); the optional contact `phone` is shown only on the admin roster screens. `last_initial` is filled from `last_name` and is the fallback ("First L.") for rows saved before full last names were kept. Admins can also add many people at once from a Google Sheet (Club roster > Import; columns Last Name, First Name, Role, Email, Phone, Family Name; rules in `src/shared/roster-import.js`): people already on the roster are skipped, never changed, and new families are added to `Families`. |
| `Sessions` | `token_hash`, `roster_id`, `created_at`, `expires_at`, `last_seen_at` | SHA-256 hashes only; the raw token never touches the sheet. |

## Recruiting activity

| Tab | Columns | Purpose |
|---|---|---|
| `Invites` | `id`, `first_name`, `last_name`, `email`, `phone`, `judge_type_id`, `relationship_id`, `status_id`, `credited_to_id`, `entered_by_id`, `finals_candidate`, `notes`, `created_at`, `updated_at` | One row per person invited. **One row = one ask** for goals and leaderboards. Email and phone are optional and help matching. Written by `logInvite` with the first contact; `updateInvite` changes `status_id`. |
| `Contacts` | `id`, `invite_id`, `method_id`, `contact_date`, `outcome`, `follow_up_date`, `entered_by_id`, `created_at` | Every call, text, email, or visit for an invite. Follow-ups never add to the ask count. |
| `Organizations` | `id`, `name`, `category_id`, `public_contact`, `claimed_by_id`, `status_id`, `notes`, `created_at`, `updated_at` | Cold-contact tracker. Claiming stops two families from contacting the same place. |
| `OrgContacts` | `id`, `org_id`, `method_id`, `contact_date`, `outcome`, `follow_up_date`, `entered_by_id`, `created_at` | Each contact with an organization. |

## NCFCA imports and matching (Phase 3)

| Tab | Columns | Purpose |
|---|---|---|
| `Imports` | `id`, `imported_at`, `imported_by_id`, `row_count`, `matched`, `needs_review`, `unmatched` | One row per paste. |
| `RegisteredJudges` | `id`, `import_id`, `ncfca_key`, `first_name`, `last_name`, `email`, `phone`, `judge_type`, `referred_by_text`, `slots`, `first_seen_date`, `judge_type_id`, `active`, `entered_by_id`, `updated_at` | Judges who signed up on NCFCA. An admin enters them on the Registered judges screen (`import_id` blank); a later paste import may add rows too. `active` = `FALSE` means removed (rows are never deleted). `referred_by_text` is the referrer's name, for reading the sheet; the credit itself is the Matches row. Email and phone are seen only on admin screens. The public slots filled and judges counts are the totals of the active rows, written to today's Snapshots row on every change. |
| `Matches` | `registered_judge_id`, `invite_id`, `credited_to_id`, `method`, `decided_by_id`, `decided_at` | `method` is `email`, `phone`, `name_referrer`, `manual`, or `auto`. An admin's "Referred by" is one `manual` row per judge; the daily refresh writes `auto` when it credits an unassigned judge whose matching asks all come from one family (it never changes a judge an admin credited); a blank `credited_to_id` means unassigned. A student's referral counts on their leaderboard row; a parent's counts toward the family total only. `invite_id` is the referrer's invite with the same email, phone, or full name, which is marked Registered. |

## History, content, and audit

| Tab | Columns | Purpose |
|---|---|---|
| `Snapshots` | `date`, `slots_filled`, `judges`, `asks`, `source` | One row per day for the burn-up charts. `source` is `judges` (written from the Registered judges list on every change), or `manual` / `import` on older rows. |
| `ScriptLibrary` | `id`, `kind`, `title`, `subject`, `html`, `sort`, `version`, `active`, `updated_at` | The members' Guide: scripts, email templates, prayer, social media policy. `kind` is `text`, `visit`, `email`, `prayer`, or `social` (older `script` = `text`, `template` = `email`). `html` allows only p, br, b, i, u, ul, ol, li, h4, and `https://` links; anything else shows as plain text. With no active rows, the Guide shows the club's starter scripts (`src/shared/guide-library.js`). |
| `UserScripts` | `roster_id`, `script_id`, `html`, `based_on_version`, `updated_at` | Each signed-in person's own version of a script (one row per person and script). A blank `html` means they went back to the club's version. When the master's `version` is newer than `based_on_version`, they see an "updated original" notice. |
| `AuditLog` | `at`, `actor_id`, `action`, `table`, `row_id`, `summary` | Who changed what. `summary` never repeats contact details. |

## What the public page reads

Only totals: slots filled, judges, the slot need and target, milestones, days left, and round coverage counts.
These come from `Snapshots`, `Milestones`, and `Config` (`publicStats`) and are cached for 5 minutes. Public responses
never include a name, email, or phone number. Each change on the Registered judges screen (`judgeSave`,
`judgeRemove`, `judgesAssign`) writes today's row from the list's totals (`source` = `judges`; the same day again
replaces the row; `asks` stays blank). There is no manual slot-count entry.
