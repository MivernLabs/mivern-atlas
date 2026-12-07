---
title: Manage MCP servers
description: Select stdio MCP servers and apply them to host configuration.
---

Initialize your Atlas project, then select a stdio server from the project root.

```sh
atlas mcp add tools --host claude --env TOOLS_TOKEN -- node tools.js
atlas mcp list
```

Atlas stores the selection in `atlas.json` and calls the host CLI to install it. Atlas updates entries it owns in the project `.mcp.json` directly. Pass each argument after `--`.

## Environment variables

Use `--env` once for each variable the server needs. Set its value in the environment that starts the host. Atlas stores the variable name. Claude Code and Copilot CLI expand references such as `${TOOLS_TOKEN}` when they start the server. Omit `--env` for Codex and Gemini CLI selections.

## Scope and hosts

- Use `--scope user` to select a server in an initialized personal profile.
- Add `--home <dir>` to work with a different home.
- Use `--host claude` to target only Claude Code.
- Use `--host all` to select every host that supports MCP management in the chosen scope, including hosts whose CLI is missing. Atlas reports a failure if a selected host needs an unavailable CLI. Atlas rejects unsupported host names before writing the selection.
- Omit `--host` to use the `hosts` list in the project manifest or personal profile. Without a list, Atlas considers all registered hosts in a project and detected hosts in user scope.

### What Atlas skips for default hosts

When you omit `--host`, Atlas groups skipped default hosts instead of failing the run. Atlas skips a default host in three cases:

- Atlas does not support the host, scope or selection option, such as `--env` on Codex or Gemini CLI.
- A planned write needs a host CLI that is unavailable.
- Atlas cannot confirm Gemini CLI trusts the project.

Atlas still checks host config files for conflicts and edits when a default host's CLI is unavailable. For hosts you name in a selection, Atlas reports unsupported targets and blocked writes as failures.

## Host support for Atlas 0.5

| Host | Scope | Default config file | Environment references |
| --- | --- | --- | --- |
| Claude Code | Project and user | `.mcp.json` or `~/.claude.json` | Supported |
| Codex | User | `~/.codex/config.toml` | Unsupported. Codex CLI writes literal environment values. |
| Gemini CLI | Trusted project and user | `.gemini/settings.json` or `~/.gemini/settings.json` | Unsupported. Gemini CLI can save expanded values in `settings.json`. |
| Copilot CLI | User | `~/.copilot/mcp-config.json` | Supported |
| Other Atlas hosts | Unsupported | None | Unsupported |

### Host config paths and overrides

The table above lists default config paths. Environment variables override the user config directory for each host:

- Claude Code uses `CLAUDE_CONFIG_DIR` to override the user config directory.
- Codex uses `CODEX_HOME` to override its config directory. Codex can read `.codex/config.toml` in trusted projects, while its MCP CLI writes only the user config.
- Gemini CLI uses `GEMINI_CLI_HOME` to replace the home directory in the user config path.
- Copilot CLI uses `COPILOT_HOME` to override its config directory. Copilot CLI reads `.mcp.json` and `.github/mcp.json` in trusted repositories. Claude Code and Copilot CLI share the project `.mcp.json`.

### Gemini CLI trust and input rules

- Atlas reads Gemini trust settings before planning a project write. To trust a project, open Gemini CLI in the project and run `/permissions`.
- On Windows, Atlas cannot verify Gemini system settings or system defaults. For `atlas mcp add`, use `--host gemini` to let Gemini CLI decide. For a deferred removal, remove the entry in Gemini CLI.
- If the server executable name starts with a hyphen, pass a path to it.
- Atlas rejects the server names `constructor`, `prototype` and `__proto__` for Gemini CLI, because Gemini CLI reports success without saving them.
- Atlas requires argument spellings that Gemini CLI preserves. For example, `8080` and `007` work, while Gemini CLI rewrites `0x10` to `16` and `1.50` to `1.5`.

### Windows CLI lookup

- For Claude Code, put the native `claude.exe` on PATH.
- For Codex and Copilot CLI, Atlas prefers native `codex.exe` and `copilot.exe` on PATH.
- Atlas can also run a global npm installation of Codex, Gemini CLI or Copilot CLI. Put the npm global bin directory and Node.js on PATH so Atlas can run the package entry point directly.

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

- On a fresh clone, a matching entry in a committed `.mcp.json` appears as current and unowned. Atlas does not remove it on that machine.
- An unowned entry that differs from the selection is a conflict.
- Removing a selection leaves an edited entry in place and drops its local record.
- Atlas keeps a deselected entry while another host selected for the same server reads that config file. When Atlas updates an owned entry in the shared project `.mcp.json`, it swaps the entry in place and preserves the rest of the file. Codex and Gemini CLI also replace entries in place. For Claude Code and Copilot CLI user configs, Atlas removes the old entry and then adds the new one. If that add fails, the entry stays missing until the next successful `atlas sync`.

## Pre-write checks and CLI failures

Atlas inspects host config files before invoking a host CLI. The same checks run in `--dry-run`, `atlas sync --check`, `atlas sync --diff` and `atlas doctor`.

### What Atlas refuses before writing

- Codex and Copilot CLI rewrite their user MCP tables during writes. Atlas checks other entries for fields the CLI could discard and names those fields before writing. The Codex check uses the 0.170.0 config fields. Older Codex versions may know fewer fields. Codex drops comments inside server tables when it rewrites them.
- Gemini CLI can save expanded placeholder values from other entries when it rewrites the MCP server map. Atlas refuses Gemini commands and arguments that contain environment placeholders. Atlas also refuses Gemini add, update and remove operations if another entry in the same file contains a placeholder, including entries Atlas owns.
- Atlas keeps the existing selection in `atlas.json` when every requested host refuses a change during planning.

### Failures during and after a write

- If a host CLI fails during a write, Atlas keeps the saved selection for a later sync.
- After a failed or interrupted Codex or Gemini CLI update, Atlas reads the config to decide whether to keep, update or drop its record.
- Atlas compares each new or replaced entry with the selection before recording ownership. If the host leaves the old entry in place, Atlas keeps its record. If the host writes a different value, Atlas names the field and leaves the entry unrecorded.
- If a write finishes before Atlas can record it, the next sync leaves the entry in place. Atlas reports a matching new entry as unowned or a replacement whose hash differs from the previous record as edited.
