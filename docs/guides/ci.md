---
title: Check guidance in CI
description: Check pins, generated instructions and installed skills on a runner.
---

Run `atlas doctor` and `atlas sync --check --diff` from the checkout root. Doctor diagnoses missing or edited skills and stale pins. Sync checks that the pinned sources match their locks and lists any files it would change. If changes are pending, it exits with 3 and leaves the checkout untouched. Keep `--diff-text` out of shared CI logs when rules or skills are private.

Commit configuration, locks, generated guidance and the Claude bridge before running CI. Commit installed skill copies under `.agents/skills/`, `.claude/skills/`, `.kiro/skills/` and any other host skill directories Atlas used.

## GitHub Actions example

Add these steps after checkout on an Ubuntu runner with Node.js 22 or later. Set the repository variable `ATLAS_VERSION` to the exact Atlas release your project uses. The short example is for projects without skills or GitHub sources.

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

Doctor writes a diagnostic array on stdout and exits with 1 when any result fails. Doctor fails on guidance budget overages for hosts listed in `atlas.json` and warns when `atlas.json` omits `hosts`. Warnings and information keep a successful exit status. See [exit codes and output](https://docs.mivern.ai/atlas/reference/exit-codes).

## Projects with MCP servers

Commit the project MCP config files Atlas writes (such as `.mcp.json`, `.cursor/mcp.json` or `.gemini/settings.json`) alongside `atlas.json` when you want CI runners without host CLIs to verify project MCP selections. See the host table in [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for the full list of project files. Because `.atlas/mcp-installs.json` stays local to each machine, a fresh CI checkout has no install record. When the committed host config already matches the selection in `atlas.json`, Atlas reports the entry as unowned, leaves the file untouched, and passes both `atlas doctor` and `atlas sync --check` without running the host CLI. If a committed entry is missing or differs from `atlas.json`, `atlas doctor` and `atlas sync --check` report the conflict, or fail on an explicit host whose CLI is unavailable when Atlas writes that host through a host CLI.

## Projects with skills or GitHub sources

Every project with skills or GitHub sources needs the following form. The fresh checkout lacks ignored caches and install records because Atlas stores them on each machine. Sync sets them up first. The Git checks fail if sync changes a tracked file or creates an unignored file. Give the runner read access if Atlas needs to fetch GitHub sources.

```yaml
- name: Install Atlas
  env:
    ATLAS_VERSION: ${{ vars.ATLAS_VERSION }}
  run: npm install -g "@mivernlabs/atlas@${ATLAS_VERSION:?Set the ATLAS_VERSION repository variable}"
- name: Prepare and check Atlas
  run: |
    atlas sync --no-input
    git diff --exit-code HEAD
    test -z "$(git status --porcelain)"
    atlas doctor --no-input --json
    atlas sync --check --diff
```

Use `--no-input` on any Atlas command to prevent prompts in scripts.
