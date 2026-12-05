# Atlas host support

Host capabilities were checked on **2026-11-25** in the Mivern Playbook host reconciliation. The table records Atlas's supported destinations in preference order. Detection uses either a listed executable on PATH or a listed directory under the selected home. User paths are relative to that home unless noted. Fresh-session discovery remains unverified.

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
| `junie` | JetBrains Junie | `.agents/skills` | `.junie/AGENTS.md` | `.agents/skills` | `junie`, `.junie` | [Instructions](https://junie.jetbrains.com/docs/guidelines-and-memory.html), [skills](https://junie.jetbrains.com/docs/agent-skills.html), [subagents](https://junie.jetbrains.com/docs/junie-cli-subagents.html) |
| `devin` | Devin Desktop | `.agents/skills` | `.devin/global_rules.md` | `.agents/skills` | `devin`, `devin-desktop`, `windsurf`, `.devin`, `.codeium/windsurf` | [Instructions](https://docs.devin.ai/desktop/cascade/memories), [skills](https://docs.devin.ai/desktop/cascade/skills) |
| `amp` | Amp | `.agents/skills`, `.claude/skills` | `.config/amp/AGENTS.md` | `.agents/skills`, `.claude/skills` | `amp`, `.config/amp` | [Instructions](https://ampcode.com/docs/customize/agents-md), [skills](https://ampcode.com/docs/customize/skills) |
| `kiro` | Kiro | `.kiro/skills` | `.kiro/steering/AGENTS.md` | `.kiro/skills` | `.kiro` | [Instructions](https://kiro.dev/docs/steering), [skills](https://kiro.dev/docs/skills) |
| `goose` | Goose | `.agents/skills`, `.claude/skills` | `.config/goose/.goosehints` | `.agents/skills` | `goose`, `.config/goose` | [Instructions](https://goose-docs.ai/docs/guides/context-engineering/using-goosehints), [skills](https://goose-docs.ai/docs/guides/context-engineering/using-skills) |
| `factory` | Factory Droid | `.agents/skills` | `.factory/AGENTS.md` (filename inferred) | `.agents/skills` | `droid`, `.factory` | [Instructions](https://docs.factory.com/cli/configuration/agents-md), [skills](https://docs.factory.com/cli/configuration/skills) |
| `cline` | Cline | `.claude/skills` | `.cline/rules/atlas.md` (Atlas owns the file) | `.cline/skills` | `.cline` | [Instructions](https://docs.cline.bot/customization/cline-rules), [skills](https://docs.cline.bot/customization/skills) |
| `muse` | Muse Code | `.agents/skills`, `.claude/skills` | Undocumented | `.agents/skills`, `.claude/skills` | `muse`, `.config/muse` | [Instructions](https://dev.meta.ai/docs/muse-code/configuration.md), [skills](https://dev.meta.ai/docs/muse-code/extending.md) |

## Instruction discovery

Root `AGENTS.md` is the shared project entrypoint. Claude loads it by default only in the absence of a project `CLAUDE.md`. Atlas initializes a Claude bridge and checks the active import. Gemini CLI needs `AGENTS.md` added to `context.fileName` for project discovery. Atlas leaves project `GEMINI.md` to the user.

Copilot, Cursor, Amp, Goose and Factory can load a nested `AGENTS.md` when working in its folder, including folders without an Atlas scope. Gemini CLI can read it when configured or when a `GEMINI.md` imports it. Claude Code loads the folder's `CLAUDE.md` on demand. Codex reads guidance from the project root down to the directory where the session started. Antigravity combines project `AGENTS.md` and `GEMINI.md` in the root and reads no subfolders. The root scope index directs agents to read the applicable file before editing.

Antigravity combines global `AGENTS.md` and `GEMINI.md` and truncates files over 24,000 bytes. Atlas writes the full section into `~/.gemini/AGENTS.md`. When targeting Gemini CLI, it also writes an `@AGENTS.md` bridge in `~/.gemini/GEMINI.md`. Gemini CLI inlines the bare import. Antigravity's documented inline syntax uses a Markdown link with an `@` prefix. OpenCode prefers its own global file and falls back to Claude's only when its file is missing.

Zed loads the first matching instructions file. `.rules`, `.cursorrules`, `.clinerules`, and `.github/copilot-instructions.md` take precedence over `AGENTS.md`. Atlas leaves those higher-priority paths alone. Junie scans Markdown under `.agents/` outside `skills/` as subagent definitions. Atlas writes Markdown under `.agents/` only as installed skill content.

## Skill covering and duplicates

Atlas minimizes the number of destination directories, preferring `.agents/skills`, then `.claude/skills`, then host-specific paths when covers are equally small. All 16 project hosts use `.agents/skills`, `.claude/skills`, and `.kiro/skills`. Codex and Claude together use the first two. Copilot's shared skill locations are documented for the CLI. The VS Code harness's support remains unverified.

Doctor warns when a host can read the same skill name from several directories, including Codex's legacy `~/.codex/skills`. Cursor, Copilot CLI, Goose, and Muse Code have no documented handling for duplicate names. OpenCode uses the later source, Amp uses the first match, and Gemini CLI gives `.agents/skills` precedence within a scope. Atlas publishes the new covering-set copies before removing obsolete Atlas-managed copies that still match their installed digest. Doctor groups duplicate warnings by skill name for the selected hosts and omits OpenCode and Amp from those warnings.
