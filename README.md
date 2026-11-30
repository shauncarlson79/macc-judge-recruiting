# ai-governance-kit

AI Governance and Instructions to use for any AI Coding & Development Projects.

Shaun Carlson's foundation for AI-assisted coding: the governance, guardrails, CI and workflow skills built for the
Lake Lights & Holiday Nights site, packaged so any new project starts with them.

## Use it in a session

1. Start a Claude Code session on your project repo.
2. Add this kit to the session: ask Claude to "add shauncarlson79/ai-governance-kit and set up governance".
   Claude attaches and clones the kit, which loads the `governance-setup` skill.
3. Claude reads your project, interviews you, posts a plan for approval, installs the files on a
   `claude/governance-setup` branch, and asks before opening a draft PR. Nothing reaches `main` until you merge.

## What it installs

| Part | Files | Tier |
|---|---|---|
| Policy | `GOVERNANCE.md`, `AGENTS.md`, `ADDENDA.md`, `CLAUDE.md`, `GEMINI.md`, `SECURITY.md`, `docs/HANDOFF.md`, `docs/ai-lessons.md`, `docs/branch-protection.md` | 1 (docs/ 3) |
| Guardrails | `.claude/settings.json` (deny list: no push to main, no force, no merge, no deploy or secrets), `.github/CODEOWNERS`, PR template with AI disclosure | 1 |
| CI | `.github/workflows/ci.yml` (build, test, lint, dependency audit, gitleaks) and `gemini-review.yml` (adversarial review on ready PRs; needs `GEMINI_API_KEY`) | 1 |
| Skills | `issue-triage` (labels, proposals, approval gates) and `manager` (child sessions, status board) | 1 |

Core rules it brings: propose never publish; plan first with size and test plan; exact approval phrases; every gate
as a push notification plus Approve / Revise buttons; Owner-only merges; untrusted input stays untrusted; and the
lessons in `templates/docs/ai-lessons.md`.

## Layout

- `templates/` — the files, with `{{PLACEHOLDER}}` values filled at install time.
- `packs/` — stack add-ons (`node`, `cloudflare-workers`): default answers, CI setup steps, permission entries.
- `tools/install.py` — fills and writes the templates; refuses to overwrite or to leave a placeholder unfilled.
- `.claude/skills/governance-setup/SKILL.md` — the interview and install flow Claude follows.

## Keeping it current

When a project teaches a new lesson, add it to that project's `docs/ai-lessons.md` and to
`templates/docs/ai-lessons.md` here (a small PR on this repo).
