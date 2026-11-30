# Stack packs

Optional add-ons the setup skill offers when the project's stack matches.

- `node/` — CI setup steps for Node (npm), default commands, and permission allow-list entries.
- `cloudflare-workers/` — defaults for a Cloudflare Workers + D1 project (deploy-on-merge wording, rollback,
  forbidden commands), and the `ask` list for `wrangler deploy`, remote D1 and secrets. Use it together with `node/`.

`defaults.json` values pre-fill the interview; the Owner can change any of them. `settings.patch.json` is merged
into `.claude/settings.json` (allow and ask lists only; the deny list is never loosened).
