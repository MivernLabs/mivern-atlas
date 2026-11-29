---
title: Check guidance in CI
description: Check pins, generated instructions and installed skills on a runner.
---

Run both `atlas doctor` and `atlas sync --dry-run` from the checkout root. Doctor fails when an installed skill copy is missing, when its `SKILL.md` or a supporting file has local edits, or when the skill lock is missing or stale. Dry-run sync also checks that pinned sources still match their locks. Inspect the preview for planned writes. A successful preview can still report changes.

Commit configuration, locks, generated guidance and the Claude bridge before running CI. Commit installed skill copies under `.agents/skills/`, `.claude/skills/`, `.kiro/skills/` and any other host skill directories Atlas used.

## GitHub Actions example

Add these steps after checkout on an Ubuntu runner with Node.js 22 or later. Set the repository variable `ATLAS_VERSION` to the exact Atlas release your project uses. Store a classic token with `read:packages` and access to the MivernLabs packages in the `ATLAS_PACKAGES_TOKEN` secret.

```yaml
- name: Install Atlas
  env:
    ATLAS_VERSION: ${{ vars.ATLAS_VERSION }}
    NODE_AUTH_TOKEN: ${{ secrets.ATLAS_PACKAGES_TOKEN }}
    NPM_CONFIG_USERCONFIG: ${{ runner.temp }}/atlas.npmrc
  run: |
    printf '%s\n' '@mivernlabs:registry=https://npm.pkg.github.com' '//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}' > "$NPM_CONFIG_USERCONFIG"
    npm install -g "@mivernlabs/atlas@${ATLAS_VERSION:?Set the ATLAS_VERSION repository variable}"
- name: Check Atlas
  run: |
    atlas doctor --no-input --json
    atlas sync --dry-run
```

Doctor writes a diagnostic array on stdout and exits with 1 when any result fails. Warnings and information keep a successful exit status. See [exit codes and output](https://docs.mivern.ai/atlas/reference/exit-codes).

If GitHub sources need a warm cache on a clean runner, provide read access and run `atlas sync --dry-run` first, then `atlas sync` to populate it. Check that the real sync did not change tracked artifacts with `git diff --exit-code HEAD`. Use `git status --short` to inspect new files. Run doctor and dry-run sync after warming the cache.

Use `--no-input` on any Atlas command to prevent prompts in scripts.
