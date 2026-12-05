---
title: Host support and file paths
description: Find Atlas host IDs, detection signals, instruction files and skill directories.
---

User paths are relative to the selected home unless an environment variable overrides them. Project paths are relative to the project root. Detection looks for an executable on `PATH` or a directory in the selected home. Use `atlas hosts --scope user --json` to inspect detection, the profile's selection and the skill directory Atlas uses for each host.

| ID | Host | Project skill dirs | User instruction file | User skill dirs | Detection | Sources |
|---|---|---|---|---|---|---|
| `codex` | Codex | `.agents/skills` | `AGENTS.override.md` if nonempty, otherwise `AGENTS.md` under `$CODEX_HOME` (default `.codex`) | `.agents/skills` | `codex`, `.codex`, configured `CODEX_HOME` | [Instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [skills](https://learn.chatgpt.com/docs/build-skills) |
| `claude` | Claude Code | `.claude/skills` | `.claude/CLAUDE.md` | `.claude/skills` | `claude`, `.claude` | [Instructions](https://code.claude.com/docs/en/memory), [skills](https://code.claude.com/docs/en/skills) |
| `opencode` | OpenCode | `.agents/skills`, `.claude/skills` | `.config/opencode/AGENTS.md` | `.agents/skills`, `.claude/skills` | `opencode`, `.config/opencode` | [Instructions](https://opencode.ai/docs/rules), [skills](https://opencode.ai/docs/skills) |
| `antigravity` | Antigravity | `.agents/skills` | `.gemini/AGENTS.md` | `.gemini/config/skills` | `agy`, `.gemini/config`, `.gemini/antigravity`, `.gemini/antigravity-cli` | [Instructions](https://antigravity.google/docs/rules), [skills](https://antigravity.google/docs/skills) |
| `gemini` | Gemini CLI | `.agents/skills` | `.gemini/GEMINI.md` (import) | `.agents/skills` | `gemini` | [Instructions](https://geminicli.com/docs/cli/gemini-md), [imports](https://geminicli.com/docs/reference/memport), [skills](https://geminicli.com/docs/cli/skills) |
| `cursor` | Cursor | `.agents/skills`, `.claude/skills` | Settings UI | `.agents/skills`, `.claude/skills` | `agent`, `cursor`, `.cursor` | [Instructions](https://cursor.com/docs/context/rules), [skills](https://cursor.com/docs/context/skills), [CLI](https://cursor.com/docs/cli/using) |
| `copilot` | Copilot | `.agents/skills`, `.claude/skills` | `copilot-instructions.md` under `$COPILOT_HOME` (default `.copilot`) | `.agents/skills` | `copilot`, `.copilot`, configured `COPILOT_HOME` | [Instructions](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions), [skills](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills) |
| `zed` | Zed | `.agents/skills` | `.config/zed/AGENTS.md` | `.agents/skills` | `zed`, `.config/zed` | [Instructions](https://zed.dev/docs/ai/instructions), [skills](https://zed.dev/docs/ai/skills) |
| `junie` | Junie | `.agents/skills` | `.junie/AGENTS.md` | `.agents/skills` | `junie`, `.junie` | [Instructions](https://junie.jetbrains.com/docs/guidelines-and-memory.html), [skills](https://junie.jetbrains.com/docs/agent-skills.html), [subagents](https://junie.jetbrains.com/docs/junie-cli-subagents.html) |
| `devin` | Devin Desktop | `.agents/skills` | `.devin/global_rules.md` | `.agents/skills` | `devin`, `devin-desktop`, `windsurf`, `.devin`, `.codeium/windsurf` | [Instructions](https://docs.devin.ai/desktop/cascade/memories), [skills](https://docs.devin.ai/desktop/cascade/skills) |
| `amp` | Amp | `.agents/skills`, `.claude/skills` | `.config/amp/AGENTS.md` | `.agents/skills`, `.claude/skills` | `amp`, `.config/amp` | [Instructions](https://ampcode.com/docs/customize/agents-md), [skills](https://ampcode.com/docs/customize/skills) |
| `kiro` | Kiro | `.kiro/skills` | `.kiro/steering/AGENTS.md` | `.kiro/skills` | `.kiro` | [Instructions](https://kiro.dev/docs/steering), [skills](https://kiro.dev/docs/skills) |
| `goose` | Goose | `.agents/skills`, `.claude/skills` | `.config/goose/.goosehints` | `.agents/skills` | `goose`, `.config/goose` | [Instructions](https://goose-docs.ai/docs/guides/context-engineering/using-goosehints), [skills](https://goose-docs.ai/docs/guides/context-engineering/using-skills) |
| `factory` | Factory Droid | `.agents/skills` | `.factory/AGENTS.md` (filename inferred) | `.agents/skills` | `droid`, `.factory` | [Instructions](https://docs.factory.com/cli/configuration/agents-md), [skills](https://docs.factory.com/cli/configuration/skills) |
| `cline` | Cline | `.claude/skills` | `.cline/rules/atlas.md` (Atlas owns the file) | `.cline/skills` | `.cline` | [Instructions](https://docs.cline.bot/customization/cline-rules), [skills](https://docs.cline.bot/customization/skills) |
| `muse` | Muse Code | `.agents/skills`, `.claude/skills` | Undocumented | `.agents/skills`, `.claude/skills` | `muse`, `.config/muse` | [Instructions](https://dev.meta.ai/docs/muse-code/configuration.md), [skills](https://dev.meta.ai/docs/muse-code/extending.md) |

## Project instructions

Atlas renders the root and configured scopes to `AGENTS.md`. For Claude Code, keep `@AGENTS.md` in `CLAUDE.md` at that level, or keep `@../AGENTS.md` in its `.claude/CLAUDE.md`. Atlas creates the root bridge on initialization and the scoped bridge when it creates scoped guidance, if neither Claude file exists.

Claude Code loads `CLAUDE.md` from its starting folder and every folder above it. On every platform, Claude Code treats any `@` import in a parent `CLAUDE.md` whose target lies outside the starting folder as external. When you start Claude Code in a scoped folder such as `packages/api/`, Claude Code loads the root `CLAUDE.md`, but the root bridge's `@AGENTS.md` points outside that folder. Until you allow external imports, Claude Code skips the root `AGENTS.md` and loads only the scoped guidance. When you start Claude Code below a scope, Claude Code skips that scope's `AGENTS.md` as well.

Claude Code asks once per clone whether to allow external imports and highlights "No, disable external imports". Pressing Enter turns external imports off for that clone, and Claude Code does not ask again. Claude Code keeps that choice per clone and asks again in a new clone at another path. To load root guidance, start Claude Code at the repository root, or allow external imports in one interactive session per clone by choosing Yes instead of pressing Enter. `claude -p` shows no dialog, so it loads root guidance from a scoped folder only after one interactive session allows external imports in that clone. See the Claude Code memory docs on [loading `CLAUDE.md` files](https://code.claude.com/docs/en/memory.md#how-claudemd-files-load) and [importing additional files](https://code.claude.com/docs/en/memory.md#import-additional-files).

For Gemini CLI project discovery, include `AGENTS.md` in Gemini's `context.fileName` setting or import it from project `GEMINI.md`. Atlas leaves project `GEMINI.md` to you. See [Gemini CLI instruction configuration](https://geminicli.com/docs/cli/gemini-md).

## Personal instructions

Codex uses a nonempty `AGENTS.override.md` in preference to `AGENTS.md`. For a selected Codex host, Atlas sets a missing top-level `project_doc_max_bytes = 65536` in `config.toml`. Existing values remain in place. Doctor reports values below 65,536 or invalid values. See [environment variables](https://docs.mivern.ai/atlas/reference/environment) for home overrides.

Atlas puts Gemini CLI's managed import in `.gemini/GEMINI.md` and renders shared instructions into `.gemini/AGENTS.md`. Antigravity reads the shared file directly. Keep your own Cline instructions in separate files beside `.cline/rules/atlas.md`.

## Skill discovery

Atlas chooses the fewest supported paths that cover the selected hosts. In a tie it prefers `.agents/skills`, then `.claude/skills`, then host-specific paths. All project hosts together use `.agents/skills`, `.claude/skills` and `.kiro/skills`. Doctor also scans additional discovery locations for duplicate skill names, such as the legacy Codex skill directory. The table lists Atlas install destinations. A host may discover additional copies from its own paths.

The registry includes host documentation links and notes. Check discovery in a fresh session of the host you use.
