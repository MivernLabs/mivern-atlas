---
title: Check guidance in CI
description: Check pins, generated instructions and installed skills on a runner.
---

Run `atlas doctor` and `atlas sync --check --diff` from the checkout root. Doctor diagnoses missing or edited skills and stale pins. Sync checks that the pinned sources match their locks and lists any files it would change. If changes are pending, it exits with 3 and leaves the checkout untouched. Keep `--diff-text` out of shared CI logs when rules or skills are private.

Commit configuration, locks, generated guidance and the Claude bridge before running CI. Commit installed skill copies under `.agents/skills/`, `.claude/skills/`, `.kiro/skills/` and any other host skill directories Atlas used.

## GitHub Actions example

Add these steps after checkout on an Ubuntu runner with Node.js 22 or later. Set the repository variable `ATLAS_VERSION` to the exact Atlas release your project uses. You do not need a secret or token.

```yaml
- name: Install Atlas
  env:
    ATLAS_VERSION: ${{ vars.ATLAS_VERSION }}
  run: npm install -g "@mivernlabs/atlas@${ATLAS_VERSION:?Set the ATLAS_VERSION repository variable}"
- name: Check Atlas
  run: |
    atlas doctor --no-input --json
    atlas sync --check --diff
```

Doctor writes a diagnostic array on stdout and exits with 1 when any result fails. Warnings and information keep a successful exit status. See [exit codes and output](https://docs.mivern.ai/atlas/reference/exit-codes).

A fresh runner can lack ignored files that sync restores, such as verified caches or this machine's skill install records. If your checkout needs these files, run `atlas sync` first and use `git diff --exit-code HEAD` and `git status --porcelain` to verify that sync left the tracked checkout intact and created no unignored files. Give the runner read access if Atlas needs to fetch GitHub sources. Run doctor and the sync check after this setup.

Use `--no-input` on any Atlas command to prevent prompts in scripts.
