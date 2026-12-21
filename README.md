# Judge Recruiting Hub

A mobile-friendly hub any NCFCA club can run to recruit community judges for its tournament. Each club runs its own
copy, with its own Google account, tracker sheet and settings. It was first built for the Moorhead Area
Communicators Club (MACC).

- Public page: the club's progress toward its judge slots, how to sign up as a judge, and contacts.
- Recruiter portal: a step-by-step guide, personal goals, scripts, email templates, leaderboards, and charts.
- Admin: goals and settings, roster, NCFCA judge-list import with rule-based matching.

## Get started

Setting up the hub for your club takes about an hour and needs no installs: everything runs in a browser and in
Google Cloud Shell. In short:

1. Use a Google account for the club (for example a shared judges inbox).
2. Create two Google Sheets: a production tracker and a staging tracker for testing.
3. Create two Apps Script projects (production and staging) and set each one up as a web app.
4. In Cloud Shell, copy this repository and deploy it with the commands in the guide.
5. Run `setup`, add yourself as the first admin, sign in, and put your club's details in **Settings**.

**Follow the full step-by-step guide, with every command: [`docs/new-club.md`](docs/new-club.md).**

**Easier: copy the club template.** Make a copy of one template sheet, answer its setup screen, and deploy once, with
no Cloud Shell: [`docs/club-template.md`](docs/club-template.md).

Already running the hub? To install a newer version, see
[Updating to a newer version](docs/new-club.md#updating-to-a-newer-version-redeploying).

**No AI ever reviews judge, prospect, or roster data.** AI tools help with code only. See `AGENTS.md` §11.

## Where things are

- `AGENTS.md` and `GOVERNANCE.md`: rules for AI-assisted work in this repo (read first).
- `docs/HANDOFF.md`: current status, decisions, and next tasks.
- `docs/branch-protection.md`: GitHub settings the Owner applies.
- `docs/architecture.md`, `docs/data-model.md`, `docs/no-ai-policy.md`: how the app works and how judge data is protected.
- `docs/new-club.md`: step-by-step setup of a new copy of the hub for another club, and how to redeploy updates.
- `docs/club-template.md`: the club template (make a copy, setup screen), making the template, and updating copies.

## Develop

Needs Node 22. No packages to install yet.

- `npm run check`: syntax and manifest check
- `npm test`: unit tests and the no-AI guard
- `npm run lint`: project rules
- `npm run dev`: local preview at http://localhost:8080

Deploying: [`docs/new-club.md`](docs/new-club.md) (by hand from Cloud Shell). Automatic deploys from GitHub: `docs/deploy.md`.

Questions or problems: open an issue at https://github.com/shauncarlson79/macc-judge-recruiting/issues.
