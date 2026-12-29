---
title: Share one AGENTS.md across Claude Code, Cursor and Copilot
description: Set up one AGENTS.md file with Atlas so Claude Code, Cursor, Copilot and other coding agents read the same rules.
---

Each coding agent looks for project instructions in its own file, so teams copy rules across files and the copies drift. This guide sets up one `AGENTS.md` that Claude Code, Cursor, Copilot and other coding agents read. Mivern Atlas renders your authored rules and pinned packs into root `AGENTS.md` and creates `CLAUDE.md` with an `@AGENTS.md` import.

## Install Atlas

Atlas 0.5.0 needs Node.js 22 or newer. Install the CLI globally and check the version.

```sh
npm install -g @mivernlabs/atlas@0.5.0
atlas --version
```

The [install guide](https://docs.mivern.ai/atlas/getting-started/install) also provides standalone binaries.

## Set up AGENTS.md

Run `atlas init` in the project root. It creates `atlas.json` with the `core` pack selected, scaffolds `.atlas/rules/project.md` and writes `AGENTS.md`, `CLAUDE.md` and `atlas.lock.json`. Pin a pack from the [packs catalog](https://docs.mivern.ai/atlas/packs) that matches your stack, such as `typescript@1.1.0`. `atlas add` syncs the guidance, and `atlas doctor` checks it.

```sh
atlas init
atlas add typescript@1.1.0
atlas doctor
```

Author project rules in `.atlas/rules/*.md`. `atlas sync` renders local rules first, then pinned packs in manifest order, into a managed section of root `AGENTS.md`. The generated preamble tells agents that local rules win over a conflicting pack rule.

Atlas wraps the managed section in `atlas:begin` (with a SHA-256 checksum) and `atlas:end` comments, and keeps bytes outside those markers. Before replacing the section, Atlas checks the hash and reports hand edits instead of overwriting them.

## Import existing instructions

Extract rules from existing agent instruction files with `atlas import`.

```sh
atlas import --dry-run
atlas import --apply
```

Review the created files, then remove the listed lines from the source files to avoid duplicates. See the [import reference](https://docs.mivern.ai/atlas/reference/cli/import).

## How each agent reads AGENTS.md

- Claude Code reads `CLAUDE.md`. Atlas creates `CLAUDE.md` with an `@AGENTS.md` import if none exists, and `atlas doctor` reports an existing `CLAUDE.md` that lacks it.
- Cursor reads project `AGENTS.md`, including nested files.
- Copilot reads project `AGENTS.md`, `.github/copilot-instructions.md`, `CLAUDE.md` and `GEMINI.md`.
- Codex, OpenCode, Amp, Junie, Zed, Factory Droid, Goose and Muse Code read project `AGENTS.md`. Zed reads only the first matching instruction file, so a legacy rules file can hide `AGENTS.md`.
- Gemini CLI needs `AGENTS.md` in its `context.fileName` setting or an import from project `GEMINI.md`. Atlas leaves `GEMINI.md` to you.

See the [host reference](https://docs.mivern.ai/atlas/reference/hosts) for the full table.

## Update rules and verify in CI

To change a rule, edit `.atlas/rules/`, run `atlas sync` and run `atlas doctor`. If someone edits the managed block directly, move the change into `.atlas/rules/` and sync, or follow the [recovery guide](https://docs.mivern.ai/atlas/guides/recovery).

Commit `atlas.json`, `atlas.lock.json`, `AGENTS.md`, `CLAUDE.md`, `.atlas/rules/`, `.atlas/.gitignore` and `.gitattributes`. Contributors clone the repository and run `atlas sync` from the root.

Run `atlas rules` to see the size of `AGENTS.md` and the budget of each host listed in `atlas.json` that has one. Codex uses a 32,768-byte default budget for project instructions along the current path. Antigravity truncates instruction files over 24,000 bytes.

In CI, run `atlas doctor` and `atlas sync --check --diff`. Doctor exits with code 1 when a check fails. `atlas sync --check` writes nothing and exits with code 3 when changes are pending. For per-path rules in `.atlas/scopes/<path>/`, see the [monorepo guide](https://docs.mivern.ai/atlas/guides/monorepo). For deeper setup steps, see the [CI guide](https://docs.mivern.ai/atlas/guides/ci), the [first project guide](https://docs.mivern.ai/atlas/getting-started/first-project) and the [rules guide](https://docs.mivern.ai/atlas/guides/custom-rules).
