# GitHub settings that enforce the policy

`GOVERNANCE.md` principle 6: infrastructure enforces, prompts advise. These are the settings Shaun applies by hand in GitHub (an AI can't and mustn't change them). Tick each box when done.

> **Plan check first:** if this repo is **private**: On a GitHub **Free** personal account, branch protection and rulesets don't apply to private repos. You need **GitHub Pro** (or make the repo public). Without it, the docs and the `.claude/settings.json` deny-list are the only guardrails.

## 1. Ruleset for `main`

Settings → Rules → Rulesets → New branch ruleset. Name: `main`. Enforcement: **Active**. Target: default branch. **Bypass list: empty.**

- [ ] Restrict deletions
- [ ] Block force pushes
- [ ] Require linear history
- [ ] Require signed commits. This is fine: squash merges made in the GitHub UI are signed by GitHub. Claude's unsigned commits only live on `claude/*` branches.
- [ ] Require a pull request before merging
  - [ ] Required approvals: **0 for now**. GitHub won't let you approve your own PR, and PRs opened from Claude sessions are authored by your account. Raise to 1 when a second reviewer joins.
  - [ ] Dismiss stale approvals on new commits
  - [ ] Require review from Code Owners: **off for now**. With you as the only code owner, it would block every PR you author. Turn it on with the second reviewer.
  - [ ] Require conversation resolution before merging
  - [ ] Allowed merge methods: **Squash** only
- [ ] Require status checks to pass. Add these after CI has run once on a PR so they show up in the list:
  - [ ] `build`
  - [ ] `dependency audit`
  - [ ] `secret scan`
  - [ ] `test`
  - [ ] `lint`

## 2. Repository settings

Settings → General:

- [ ] Pull Requests: allow **squash merging** only (untick merge commits and rebase)
- [ ] **Allow auto-merge: off**
- [ ] Automatically delete head branches: on

Settings → Actions → General:

- [ ] Workflow permissions: **Read repository contents** (not read/write)
- [ ] **Untick** "Allow GitHub Actions to create and approve pull requests"
- [ ] Fork PR workflows: require approval for all outside collaborators

Settings → Code security:

- [ ] Dependabot alerts: on (free for private repos)
- [ ] Secret scanning and push protection: on, if your plan offers it for private repos. Otherwise the `secret scan` CI job (gitleaks) covers it.

Settings → Collaborators / GitHub Apps:

- [ ] Only you have write access. Note any second reviewer here and in `GOVERNANCE.md` / `.github/CODEOWNERS`.
- [ ] The Claude GitHub App is installed on **this repo only**, not "All repositories".

## 3. Deploys

Google Apps Script (signed in as MoorheadJudges@ncfca.org):

- [ ] Apps Script API is on at script.google.com/home/usersettings
- [ ] Production web app deployment: Execute as **Me**, Who has access **Anyone**; note its deployment ID in Script Properties, not in the repo
- [ ] A separate staging project and synthetic-data staging sheet exist; the production tracker sheet is shared with no one but the Owner's accounts
- [ ] Gemini in Google Workspace is off for this account and the tracker sheet
- [ ] `CLASPRC_JSON` repository secret added only after NCFCA approval; revoke anytime at myaccount.google.com/permissions

## 4. After setup

- [ ] Open a throwaway PR (for example, a docs typo) and confirm that `build`, `dependency audit`, and `secret scan` run and are required, and that the merge button allows squash only.
- [ ] Note the date here: ____________
