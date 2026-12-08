---
title: Manage MCP servers
description: Select stdio MCP servers and apply them to host configuration.
---

Initialize your Atlas project, then select a stdio server from the project root.

```sh
atlas mcp add tools --host claude --env TOOLS_TOKEN -- node tools.js
atlas mcp list
```

Atlas stores the selection in `atlas.json`. Atlas edits the host config file itself for most hosts and runs the host CLI for some. Pass each argument after `--`.

## Environment variables

Use `--env` once for each variable the server needs. Set its value in the environment that starts the host. Atlas stores only the variable name in `atlas.json`.

- Claude Code, Copilot CLI, Factory Droid and Muse Code expand `${VAR}` references such as `${TOOLS_TOKEN}` when they start the server.
- Goose writes each variable name in `env_keys` and reads the value from the environment or its secret store at startup. Atlas refuses Goose `--env` names with lower-case letters because Goose looks them up in upper case. Atlas also refuses environment names that Goose drops from a server's environment, such as `PATH`, `NODE_OPTIONS`, `TEMP` and `TMP`.
- Atlas refuses `--env` for Amp, Antigravity, Cline, Codex, Cursor, Devin Desktop, Gemini CLI, Junie, Kiro, OpenCode and Zed. Omit `--env` for selections that target those hosts.

## Scope and hosts

- Use `--scope user` to select a server in an initialized personal profile.
- Add `--home <dir>` to work with a different home.
- Use `--host claude` to target only Claude Code.
- Use `--host all` to select every host that supports MCP management in the chosen scope, including hosts whose CLI is missing. Atlas reports a failure if a selected host needs an unavailable CLI. Atlas rejects unknown host names and hosts unsupported in the chosen scope before writing the selection.
- Omit `--host` to use the `hosts` list in the project manifest or personal profile. Without a list, Atlas considers all registered hosts in a project and detected hosts in user scope.

### Set `hosts` before your first `atlas mcp add`

Without a `hosts` list in `atlas.json`, running `atlas mcp add` without `--host` in a project targets all 12 registered hosts that support project scope. Atlas then writes one config file for each eligible host, up to 11 files in total:

- `.amp/settings.json` for Amp, or an existing `.amp/settings.jsonc`
- `.agents/mcp_config.json` for Antigravity
- `.mcp.json` for Claude Code and Muse Code
- `.cursor/mcp.json` for Cursor
- `.devin/mcp_config.json` for Devin Desktop, when `devin` is on `PATH`, unless the project sits inside a parent Git or Jujutsu repository
- `.factory/mcp.json` for Factory Droid
- `.gemini/settings.json` for Gemini CLI, when Gemini CLI trusts the project and `gemini` is on `PATH`
- `.junie/mcp/mcp.json` for Junie
- `.kiro/settings/mcp.json` for Kiro
- `opencode.jsonc` for OpenCode, or an existing `opencode.json`, `.opencode/opencode.jsonc` or `.opencode/opencode.json`
- `.zed/settings.json` for Zed

Add a top-level `hosts` array to `atlas.json` before running `atlas mcp add` so Atlas writes only the files for hosts your team uses:

```json
{
  "schema": 2,
  "packs": {},
  "hosts": ["claude", "cursor"]
}
```

Use any ID from the [host reference](https://docs.mivern.ai/atlas/reference/hosts). See the [manifest reference](https://docs.mivern.ai/atlas/reference/manifest) for how `hosts` also controls project guidance budget checks.

### What Atlas skips for default hosts

When you omit `--host`, Atlas groups skipped default hosts instead of failing the run. Atlas skips a default host in three cases:

- Atlas does not support the host, scope or selection option, such as project scope on Goose or `--env` on Cursor or Gemini CLI.
- A planned write needs a host CLI that is unavailable.
- Atlas cannot confirm Gemini CLI trusts the project.

Atlas still checks host config files for conflicts and edits when a default host's CLI is unavailable. For hosts you name in a selection, Atlas reports unsupported targets and blocked writes as failures.

## Host support for Atlas 0.5

| Host | Project scope | User scope | Config file Atlas edits | How Atlas writes | Environment references |
| --- | --- | --- | --- | --- | --- |
| Amp | Supported | Supported | `.amp/settings.json` (or `.jsonc`); `~/.config/amp/settings.json` (or `.jsonc`) | Atlas edits the file | Unsupported |
| Antigravity | Supported | Supported | `.agents/mcp_config.json`; `~/.gemini/config/mcp_config.json` | Atlas edits the file | Unsupported |
| Claude Code | Supported | Supported | `.mcp.json`; `~/.claude.json` | `claude` CLI (see notes) | Supported |
| Cline | Unsupported | Supported | `~/.cline/data/settings/cline_mcp_settings.json` | `cline` CLI | Unsupported |
| Codex | Unsupported | Supported | `~/.codex/config.toml` | `codex` CLI | Unsupported |
| Copilot CLI | Unsupported | Supported | `~/.copilot/mcp-config.json` | `copilot` CLI | Supported |
| Cursor | Supported | Supported | `.cursor/mcp.json`; `~/.cursor/mcp.json` | Atlas edits the file | Unsupported |
| Devin Desktop | Supported outside a parent repository | Supported | `.devin/mcp_config.json`; `~/.config/devin/mcp_config.json` or `%APPDATA%\devin\mcp_config.json` | `devin` CLI | Unsupported |
| Factory Droid | Supported | Supported | `.factory/mcp.json`; `~/.factory/mcp.json` | Atlas edits the file | Supported |
| Gemini CLI | Trusted projects | Supported | `.gemini/settings.json`; `~/.gemini/settings.json` | `gemini` CLI | Unsupported |
| Goose | Unsupported | Supported | `~/.config/goose/config.yaml` or `%APPDATA%\Block\goose\config\config.yaml` | Atlas edits the file | `env_keys` |
| Junie | Supported | Supported | `.junie/mcp/mcp.json`; `~/.junie/mcp/mcp.json` | Atlas edits the file | Unsupported |
| Kiro | Supported | Supported | `.kiro/settings/mcp.json`; `~/.kiro/settings/mcp.json` | Atlas edits the file | Unsupported |
| Muse Code | Supported | Supported | `.mcp.json`; `~/.config/muse/settings.json` | Atlas edits project; `muse` CLI for user | Supported |
| OpenCode | Supported | Supported | `opencode.jsonc` (or `.json`, or under `.opencode/`); `~/.config/opencode/opencode.jsonc` (or `.json`) | Atlas edits the file | Unsupported |
| Zed | Supported | Supported | `.zed/settings.json`; `~/.config/zed/settings.json` or `%APPDATA%\Zed\settings.json` | Atlas edits the file | Unsupported |

### Host config paths and overrides

The table above lists default config paths. Environment variables override user config paths for these hosts:

- Claude Code uses `CLAUDE_CONFIG_DIR` to override the user config directory. Atlas ignores it when `--home` is passed.
- Cline uses `CLINE_MCP_SETTINGS_PATH` to override the settings file, `CLINE_DATA_DIR` to override its data directory and `CLINE_DIR` to override `~/.cline`. Atlas ignores all three when `--home` is passed.
- Codex uses `CODEX_HOME` to override its config directory. Codex can read `.codex/config.toml` in trusted projects, while its MCP CLI writes only the user config.
- Copilot CLI uses `COPILOT_HOME` to override its config directory. Copilot CLI reads `.mcp.json` and `.github/mcp.json` in trusted repositories.
- Gemini CLI uses `GEMINI_CLI_HOME` to replace the home directory in the user config path. Atlas ignores it when `--home` is passed.
- Muse Code and OpenCode follow an absolute `XDG_CONFIG_HOME` on every platform. Devin Desktop and Goose follow it on macOS and Linux. Zed follows it on Linux and ignores it on macOS. Atlas ignores `XDG_CONFIG_HOME` when `--home` is passed.
- Zed, Devin Desktop and Goose follow an absolute `APPDATA` on Windows. Atlas ignores `APPDATA` when `--home` is passed.
- Goose uses an absolute `GOOSE_PATH_ROOT` to move its file to `<root>/config/config.yaml`. Atlas ignores `GOOSE_PATH_ROOT` when `--home` is passed.

### Shared files and host notes

- Copilot CLI does not write project MCP entries through Atlas. It reads the project `.mcp.json` shared with Claude Code and Muse Code.
- Claude Code and Muse Code share project `.mcp.json`. When both hosts are selected for a server, including when Muse Code is selected by default because `hosts` is unset, Atlas adds, updates and removes the entry in `.mcp.json` itself even when the `claude` CLI is available. When only Claude Code is selected, Atlas runs the `claude` CLI for adds and removals and edits `.mcp.json` directly for updates.
- When two or more selected hosts resolve to one config file through links or environment overrides, they must use the same writer and expect the same entry format. Otherwise Atlas fails every host that shares the file and leaves that file unchanged.
- In user scope for Muse Code, Atlas runs `muse mcp add-json` and `muse mcp remove`, and edits `~/.config/muse/settings.json` directly to update owned entries in place.
- Devin Desktop project scope is unsupported when the Atlas project sits inside a parent Git or Jujutsu repository (`.git` or `.jj`), because the `devin` CLI edits the parent repository's `.devin/mcp_config.json` instead. Run Atlas from the repository root to manage Devin Desktop in project scope.
- Devin Desktop user scope with `--home` is unsupported on Windows, because Devin may ignore the overridden `APPDATA` and edit the real user config.
- Devin Desktop imports `.mcp.json` and `.zed/settings.json` by default. Removing Devin Desktop from a selection does not stop Devin from loading a server that remains in those files.
- Goose is user scope only. Run Atlas with `--scope user` to manage Goose. Atlas refuses Goose server names with upper-case letters because `goose configure` looks extensions up by lower-case name.
- Zed in Flatpak reads `~/.var/app/dev.zed.Zed/config/zed`, which Atlas does not manage. Zed starts project servers only after you trust the worktree.
- OpenCode writes the V1 `mcp` layout in new files and follows the existing `mcp` or `mcp.servers` layout in existing files.
- Muse Code and Cline refuse a CLI write when the settings file contains a duplicate JSON key anywhere in the file.

### Settings layers that override managed entries

`atlas mcp add`, `atlas mcp list`, `atlas sync`, `atlas sync --check` and `atlas doctor` print a warning without failing when another settings layer overrides or merges into an entry Atlas installs, updates, records or reports as up to date:

- Zed warns when `macos`, `linux`, `windows`, `dev`, `nightly`, `preview`, `stable` or `profiles.<name>.settings` defines `context_servers.<name>` in the same `settings.json`.
- Devin Desktop warns when `.devin/mcp_config.local.json` defines `mcpServers.<name>`, or when Atlas cannot read that local file.
- Goose warns when the system config (`/etc/goose/config.yaml` on macOS and Linux, or `%PROGRAMDATA%\goose\config.yaml` on Windows) or a file listed in `GOOSE_ADDITIONAL_CONFIG_FILES` defines `extensions.<name>`. Goose also warns when the `EXTENSIONS` environment variable is set, because it replaces the file's extensions. Under `--home`, Atlas checks only the selected home.

### Gemini CLI trust and input rules

- Atlas reads Gemini trust settings before planning a project write. To trust a project, open Gemini CLI in the project and run `/permissions`.
- On Windows, Atlas cannot verify Gemini system settings or system defaults. For `atlas mcp add`, use `--host gemini` to let Gemini CLI decide. For a deferred removal, remove the entry in Gemini CLI.
- If the server executable name starts with a hyphen, pass a path to it.
- Atlas rejects the server names `constructor`, `prototype` and `__proto__` for Gemini CLI, because Gemini CLI reports success without saving them.
- Atlas requires argument spellings that Gemini CLI preserves. For example, `8080` and `007` work, while Gemini CLI rewrites `0x10` to `16` and `1.50` to `1.5`.

### Windows CLI lookup

- For Claude Code, Devin Desktop and Muse Code, put the native `claude.exe`, `devin.exe` or `muse.exe` on `PATH`.
- For Cline, Codex, Copilot CLI and Gemini CLI, Atlas prefers native `cline.exe`, `codex.exe`, `copilot.exe` or `gemini.exe` on `PATH`.
- Atlas can also run a global npm installation of Cline (`cline`), Codex (`@openai/codex`), Copilot CLI (`@github/copilot`) or Gemini CLI (`@google/gemini-cli`). Put the npm global bin directory and Node.js on `PATH` so Atlas can run the package entry point directly.
- Hosts that Atlas edits directly need no host CLI on `PATH`.

## Check changes and remove a server

```sh
atlas sync --check --diff
atlas doctor
atlas mcp remove tools --dry-run
atlas mcp remove tools
```

`atlas sync` compares selections with the host config and applies pending changes. `atlas sync --check` exits with 3 for pending changes and 1 when a host fails. Inspection commands read host config files directly and leave servers stopped.

## Ownership and removal

Atlas keeps ownership records in `.atlas/mcp-installs.json` for a project, or in the selected home's `.atlas/mcp-installs.json`. These records stay on this machine.

Atlas removes or replaces an entry only when the config file and server name match a local record and the entry still has the recorded SHA-256. These rules apply when an entry is unowned, edited or shared:

- On a fresh clone, a matching entry in a committed project config file such as `.mcp.json` appears as current and unowned. Atlas does not remove it on that machine.
- An unowned entry that differs from the selection is a conflict.
- Removing a selection leaves an edited entry in place and drops its local record.
- Atlas keeps a deselected entry while another host selected for the same server reads that config file. Atlas replaces owned entries in place when it edits the file directly (for Amp, Antigravity, Cursor, Factory Droid, Goose, Junie, Kiro, OpenCode, Zed, project `.mcp.json` and Muse Code user settings) and preserves the rest of the file, including comments where the format supports them. Cline, Codex, Devin Desktop and Gemini CLI also replace entries in place through their host CLIs. For Claude Code user config (`~/.claude.json`) and Copilot CLI user config (`~/.copilot/mcp-config.json`), Atlas runs the host CLI to remove the old entry and then add the new one. If that add fails, the entry stays missing until the next successful `atlas sync`.

## Pre-write checks and CLI failures

Atlas inspects host config files before editing a file or invoking a host CLI. The same checks run in `--dry-run`, `atlas sync --check`, `atlas sync --diff` and `atlas doctor`.

### What Atlas refuses before writing

- Codex and Copilot CLI rewrite their user MCP tables during writes. Atlas checks other entries for fields the CLI could discard and names those fields before writing. The Codex check uses the 0.170.0 config fields. Older Codex versions may know fewer fields. Codex drops comments inside server tables when it rewrites them.
- Gemini CLI can save expanded placeholder values from other entries when it rewrites the MCP server map. Atlas refuses Gemini commands and arguments that contain environment placeholders. Atlas also refuses Gemini add, update and remove operations if another entry in the same file contains a placeholder, including entries Atlas owns.
- Muse Code user adds and removals and Cline CLI writes rewrite the settings file and can collapse duplicate keys. Before running either CLI, Atlas checks the whole file and refuses the write if any object contains a duplicate JSON key.
- For JSON and JSONC files Atlas edits directly, and for Devin Desktop before running the `devin` CLI, Atlas refuses a repeated MCP table key, a repeated server name or a duplicate field inside the managed entry. For Muse Code user settings, Atlas refuses a file that contains both `mcpServers` and legacy `mcp_servers`. For OpenCode, Atlas refuses a legacy server named `servers` at `mcp.servers` and refuses a server named `servers` in a V1 `mcp` table.
- For JSON, JSONC and YAML files Atlas edits directly, Atlas refuses an in-place update when a changed or removed field holds a comment that the edit would remove. For Goose, Atlas also refuses a `config.yaml` with repeated keys, unresolvable or excessive aliases, a comment inside empty braces (`{}`) or an `extensions` flow mapping such as `extensions: { a: ... }`.
- For Amp and OpenCode, Atlas refuses a scope that has more than one candidate config file, such as both `settings.json` and `settings.jsonc`. For Devin Desktop user scope, Atlas refuses to run the `devin` CLI if a link in the config folder path changed so the CLI would reach a different file.
- Atlas keeps the existing selection in `atlas.json` when every requested host refuses a change during planning.

### Failures during and after a write

- If a host CLI fails during a write, Atlas keeps the saved selection for a later sync.
- After a failed or interrupted Cline, Codex, Devin Desktop or Gemini CLI update, Atlas reads the config file to decide whether to keep, update or drop its install record. If Atlas cannot read the config file after the failure, it reports the error and leaves the record for inspection.
- Atlas compares each new or replaced entry with the selection before recording ownership. If the host leaves the old entry in place, Atlas keeps its record. If the host writes a different value, Atlas names the field and leaves the entry unrecorded.
- If a write finishes before Atlas can record it, the next sync leaves the entry in place. Atlas reports a matching new entry as unowned or a replacement whose hash differs from the previous record as edited.
