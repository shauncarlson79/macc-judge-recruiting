# MACC Judge Recruiting Hub

A mobile-friendly recruiting hub for the Moorhead Area Communicators Club (NCFCA). It helps students and parents
recruit community judges for the **Moorhead, MN Qualifier, January 28–30, 2027** at Salem Church.

- Public page: club progress toward 356 judge slots needed (target 380), how to sign up as a judge, and contacts.
- Recruiter portal: a step-by-step guide, personal goals, scripts, email templates, leaderboards, and charts.
- Admin: goals and settings, roster, NCFCA judge-list import with rule-based matching.

**No AI ever reviews judge, prospect, or roster data.** AI tools help with code only. See `AGENTS.md` §11.

## Where things are

- `AGENTS.md` and `GOVERNANCE.md`: rules for AI-assisted work in this repo (read first).
- `docs/HANDOFF.md`: current status, decisions, and next tasks.
- `docs/branch-protection.md`: GitHub settings the Owner applies.
- `docs/architecture.md`, `docs/data-model.md`, `docs/no-ai-policy.md`: how the app works and how judge data is protected.
- `docs/new-club.md`: step-by-step setup of a new copy of the hub for another club, and how to redeploy updates.

## Develop

Needs Node 22. No packages to install yet.

- `npm run check`: syntax and manifest check
- `npm test`: unit tests and the no-AI guard
- `npm run lint`: project rules
- `npm run dev`: local preview at http://localhost:8080

Deploying: `docs/deploy.md`. Merging to `main` deploys once the setup there is done.

Questions: MoorheadJudges@ncfca.org
