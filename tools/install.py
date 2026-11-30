#!/usr/bin/env python3
"""Install the ai-governance-kit templates into a target repo.

Usage:
  python3 -I tools/install.py --answers answers.json --target /path/to/repo [--packs node,cloudflare-workers]
                              [--parts policy,guardrails,ci,skills] [--force] [--dry-run]

- Fills {{UPPER_CASE}} placeholders only (GitHub's ${{ github.x }} expressions are left alone).
- Pack defaults.json values pre-fill missing answers; answers.json always wins.
- Never overwrites an existing file unless --force; lists what it skipped.
- Merges pack settings.patch.json allow/ask lists into .claude/settings.json; never touches the deny list.
- Fails (exit 2) if any placeholder is left unfilled, listing each one, and writes nothing.
"""
import argparse, json, os, re, sys

KIT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PH = re.compile(r"\{\{([A-Z0-9_]+)\}\}")

PARTS = {
    "policy": ["GOVERNANCE.md", "AGENTS.md", "ADDENDA.md", "CLAUDE.md", "GEMINI.md", "SECURITY.md",
               "docs/HANDOFF.md", "docs/ai-lessons.md", "docs/branch-protection.md"],
    "guardrails": [".claude/settings.json", ".github/CODEOWNERS", ".github/PULL_REQUEST_TEMPLATE.md"],
    "ci": [".github/workflows/ci.yml", ".github/workflows/gemini-review.yml"],
    "skills": [".claude/skills/issue-triage/SKILL.md", ".claude/skills/manager/SKILL.md",
               ".claude/skills/manager/templates/common.md", ".claude/skills/manager/templates/feature-brief.md"],
}


def load_values(answers, packs):
    vals = {}
    for p in packs:
        f = os.path.join(KIT, "packs", p, "defaults.json")
        if os.path.exists(f):
            vals.update(json.load(open(f)))
    vals.update(answers)
    # CI setup snippets come from the node pack when it is chosen.
    if "node" in packs:
        vals.setdefault("CI_SETUP", open(os.path.join(KIT, "packs/node/ci-setup.yml")).read().rstrip("\n"))
        vals.setdefault("CI_SETUP_NOCACHE", open(os.path.join(KIT, "packs/node/ci-setup-nocache.yml")).read().rstrip("\n"))
    return vals


def fill(text, vals, missing, path):
    # Up to 3 passes, so a value may itself contain a placeholder (e.g. {{D1_DB}} inside MIGRATION_APPLY).
    for _ in range(3):
        new = PH.sub(lambda m: str(vals[m.group(1)]) if m.group(1) in vals else m.group(0), text)
        if new == text:
            break
        text = new
    for m in PH.finditer(text):
        missing.setdefault(m.group(1), set()).add(path)
    return text


def merge_settings(base_text, packs):
    data = json.loads(base_text)
    perms = data.setdefault("permissions", {})
    for p in packs:
        f = os.path.join(KIT, "packs", p, "settings.patch.json")
        if not os.path.exists(f):
            continue
        patch = json.load(open(f)).get("permissions", {})
        for key in ("allow", "ask"):  # never "deny": packs can't loosen the deny list
            for item in patch.get(key, []):
                if item not in perms.setdefault(key, []):
                    perms[key].append(item)
    return json.dumps(data, indent=2) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--answers", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--packs", default="")
    ap.add_argument("--parts", default="policy,guardrails,ci,skills")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    packs = [p for p in a.packs.split(",") if p]
    parts = [p for p in a.parts.split(",") if p]
    vals = load_values(json.load(open(a.answers)), packs)
    files = [f for part in parts for f in PARTS[part]]

    out, missing, skipped = {}, {}, []
    for rel in files:
        text = open(os.path.join(KIT, "templates", rel)).read()
        if rel == ".claude/settings.json":
            text = merge_settings(text, packs)
        text = fill(text, vals, missing, rel)
        if rel.endswith(".json"):
            json.loads(text)  # must stay valid JSON
        dest = os.path.join(a.target, rel)
        if os.path.exists(dest) and not a.force:
            skipped.append(rel)
            continue
        out[rel] = text

    if missing:
        print("Unfilled placeholders (nothing written):")
        for k in sorted(missing):
            print(f"  {{{{{k}}}}}  in {', '.join(sorted(missing[k]))}")
        sys.exit(2)
    for rel, text in out.items():
        print(("would write " if a.dry_run else "wrote ") + rel)
        if not a.dry_run:
            dest = os.path.join(a.target, rel)
            os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
            open(dest, "w").write(text)
    for rel in skipped:
        print(f"skipped (exists, use --force to replace): {rel}")


if __name__ == "__main__":
    main()
