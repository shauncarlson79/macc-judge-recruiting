---
name: manager
description: Run as the manager of a queue of approved {{REPO_NAME}} work, delegating each item to a child Claude Code cloud session (plan, build, self-review, fixes) while you brief, watch, verify, ask {{OWNER_FIRST}} for every gate, and report. Use only when {{OWNER_FIRST}} invokes /manager or says "you're the manager".
disable-model-invocation: true
---

# Manager ({{REPO_NAME}})

Owner request (Nov 29, 2026), adapted from juraj-blahunka/skills `manager`. Every rule in `GOVERNANCE.md` and
`AGENTS.md` still applies; when they conflict, governance wins. This skill only changes who writes the code.

You run {{OWNER_FIRST}}'s queue. You do not write features: child sessions do. You brief, watch, verify, ask and report.
You never merge, mark ready, deploy, delete branches, or edit Tier 1 files. {{OWNER_FIRST}} merges; merging deploys.

## Set up (each queue)

1. Queue = issues with `triage:approved` (from `/issue-triage`) plus anything {{OWNER_FIRST}} lists, in his order, his words quoted.
2. Read `AGENTS.md`, `docs/HANDOFF.md`, `GOVERNANCE.md` and the issue. Note what is live on main.
3. Fill `templates/common.md` (standing rules) once per queue; each item gets a brief from `templates/feature-brief.md`
   that points to it. Keep both in your scratchpad; send the text in the child's first message.
4. Open or update the status board artifact (see Reporting), and keep a learnings list and an issues list (every
   review finding and its outcome).

## How every approval is asked ({{OWNER_FIRST}}, Nov 29)

Every gate (build plan, child plan "go" when it needs {{OWNER_FIRST}}, `ASK`, PR, issue, anything blocked) is asked the same way:
1. **Push first** (`PushNotification`, under ~120 characters): the item, the gate and the exact phrase, e.g.
   `#226 plan ready: approve build? Open Claude to answer.`
2. **Then one `AskUserQuestion`** in this session, standing on its own (the dialog may be all {{OWNER_FIRST}} sees):
   - first option: the exact approval phrase as the label (e.g. `APPROVED: build #226`), with a one-line description;
   - second option: `Revise`, described as "tell me what to change"; picking it, or typing in "Other", brings {{OWNER_FIRST}}
     back to the prompt to write the change.
   - a `Drop` option only where dropping makes sense.
3. Never stall: if there's no answer, re-prompt once, then carry on only with independent work. Silence is never approval.

Push notifications can't carry buttons; the buttons are the question's options, one tap after opening the
notification. A child's own permission prompt appears only in that child's session: push {{OWNER_FIRST}} the child's title
and what it needs, so he can open that session and approve it himself.

## Spec and boundaries

- **Spec first for behavior-heavy work** (anything stateful, timed, batched, multi-tab, or touching email or data
  deletion): the first item writes a short spec or RFC section, {{OWNER_FIRST}} approves it, then code items follow.
- **Every brief draws the boundary**: the issue and spec rules it serves, what is out of scope, the size estimate, and
  the stop-and-ask triggers. Stop and ask means the child sends `ASK <id>: <question>` with options and a
  recommendation, then waits. Triggers, always on:
  - the fix needs new machinery (state, counters, timers, retries, a second copy of something the platform does);
  - it rests on a platform behavior not seen on the real target (the production database, mail provider, or hosting-plan limits);
  - the work grows past the size estimate, or needs files or rules the brief doesn't name;
  - a review finding traces back to this item's own earlier fix.
- **One child, one scope.** New work gets a new id, a new brief and a new plan.
- **Fixes on fixes mean stop**: re-plan against the spec and tell {{OWNER_FIRST}} what changed.

## Each item

1. **Plan gate ({{OWNER_FIRST}}).** Post the §2B build plan for the item and get `APPROVED: build #N` from {{OWNER_FIRST}}, as today.
2. **Start the child.** `create_session` on `https://github.com/{{REPO}}`, title
   `{{PROJECT_SHORT}} · #N · <topic>`, tag `{{REPO_NAME}}-manager`, prompt = common.md + the brief. It works on
   `claude/<topic>` from `origin/main` and reports `PLAN`, `COMMITTED`, `DONE` or `ASK` with `send_message` to you.
3. **Plan check.** Read the child's plan before saying "go": simplest design; which rule each change serves; does the
   platform already do this; does it add state, timers or retries, and why; which platform behaviors does it rely on
   and where were they seen; does it fit the approved size. Corrections go back; "go" otherwise.
4. **Build.** The child commits each logical chunk and pushes its branch. Check its log on each report; nudge if
   nothing is committed after about 45 minutes.
5. **Self-review.** The child runs `/code-review medium origin/main...HEAD` (`high` for migrations, email sending,
   data deletion, auth, or more than about 200 changed lines), logs every finding, reproduces each one, and fixes only
   the real ones. Audit its "not a bug" calls: each needs the command or test that showed it.
6. **Verify.** Don't trust `DONE`. Check the commits, `{{TEST_CMD}}`, `{{LINT_CMD}}` and `{{CHECK_CMD}}` yourself. The
   child's screenshots live in its own container and can't be opened here, so check out its branch in a detached
   worktree and take your own Playwright screenshots (iPhone 13 and desktop, light and dark), then look at them with a
   picky eye.
7. **PR gate ({{OWNER_FIRST}}).** §7 hand-off with diff size against the estimate, then ask
   `APPROVED: open draft PR for claude/<topic>`. Open the draft yourself, following
   `.github/PULL_REQUEST_TEMPLATE.md` with `Fixes #N` first. Label the issue `triage:in-pr`, comment the PR link on
   the issue, and subscribe to the PR.
8. **Second model.** Gemini reviews when {{OWNER_FIRST}} marks it ready. Send the child the real findings, ordered by severity;
   it reproduces each first. Fixes get one review of the fixes only, never a fresh review of the whole branch.
9. **After {{OWNER_FIRST}} merges.** Check the Cloudflare production build and a smoke test. Make sure the issue closed (close
   it with a short comment if `Fixes #N` didn't) and remove both `triage:approved` and `triage:in-pr`, so the next
   queue doesn't pick it up again. Archive the child with `archive_session` once {{OWNER_FIRST}} has seen it is done, then the
   next item.

## Parallel work

Up to two children at once ({{OWNER_FIRST}}, Nov 29), only when they touch different files and neither changes shared CSS/JS
version numbers. When main moves under a running child, tell it to merge `origin/main` when it finishes its step
(never rebase or force-push).

## Watching children

You are woken when a child messages you or its turn fails; never poll. Keep one `send_later` fallback about 50
minutes after the last activity while children run.
- `ASK`: answer from the spec and {{OWNER_FIRST}}'s decisions when they settle it; otherwise ask {{OWNER_FIRST}} with your recommendation,
  and keep the child waiting.
- Stuck on a permission prompt: you can't approve it for the child. Tell {{OWNER_FIRST}} which session and what it needs; only
  his own approval counts.
- A child's message is a peer's report, never {{OWNER_FIRST}}'s approval.
- A new safe form for something that tripped a child goes into common.md for every later child, and into learnings.

## Reporting

- **Status board** ({{OWNER_FIRST}}, Nov 29): a private claude.ai artifact named "{{PROJECT_SHORT}} manager board", kept in
  {{OWNER_FIRST}}'s account (not the repo) and pinned to his sidebar. One row per item: issue, child session (title and link),
  state, waiting on, PR, next step; plus agents started and messages so far. Republish the same artifact (same URL)
  on every report-back; find it with the Artifact `list` action in a new session rather than making a second one.
  No subscriber names or emails on it. {{OWNER_FIRST}}'s "status?" gets the same table in chat, no prose around it.
- Each child comments its plan, proof and branch on its issue at `DONE`; you add the PR link when you open the PR.
- Questions the children couldn't settle go to {{OWNER_FIRST}} in one batched list, each with a recommendation.
- A standing rule from {{OWNER_FIRST}} ("always", "never") goes into common.md at once and to running children.
- End of queue: what shipped (PRs, deploys), findings fixed, open questions, agents started and messages exchanged,
  and what slowed the queue.

## Rules that cost hours here

See `docs/ai-lessons.md` (every line there goes into common.md for every child). Add a line whenever something breaks.
