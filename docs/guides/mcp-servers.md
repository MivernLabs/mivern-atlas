---
title: Manage MCP servers
description: Select stdio MCP servers and apply them to host configuration.
---

Initialize your Atlas project, then select a stdio server from the project root.

```sh
atlas mcp add tools --host claude --env TOOLS_TOKEN -- node tools.js
atlas mcp list
```

Atlas stores the selection in `atlas.json` and calls the host CLI to install it. Pass each argument after `--`.

## Environment variables

Use `--env` once for each variable the server needs. Set its value in the environment that starts the host. Atlas stores the variable name. Claude Code and Copilot CLI expand references such as `${TOOLS_TOKEN}` when they start the server. Codex and Gemini CLI selections require omitting `--env`.

## Scope and hosts

- Use `--scope user` to select a server in an initialized personal profile.
- Add `--home <dir>` to work with a different home.
- Use `--host claude` to target only Claude Code.
- Omit `--host` to target all registered hosts in a project. In user scope, Atlas uses the profile's host list or detected hosts.
- Atlas groups skipped default hosts when the host is unsupported, when a planned write requires an unavailable CLI, or when Atlas cannot confirm Gemini trusts the project. Atlas reports unsupported hosts and blocked writes as failures for hosts you name.
- Atlas checks config files for conflicts and edits even when a default host's CLI is unavailable.

## Host support for Atlas 0.5

| Host | Scope | Environment references |
| --- | --- | --- |
| Claude Code | Project and user | Supported |
| Codex | User | Unsupported. The Codex CLI writes literal environment values. |
| Gemini CLI | Trusted project and user | Unsupported. The Gemini CLI can save expanded values in its settings file. |
| Copilot CLI | User | Supported |
| Other Atlas hosts | Unsupported | Unsupported |

- **Claude Code** writes `.mcp.json` in the project or `~/.claude.json` in user scope. `CLAUDE_CONFIG_DIR` overrides the user config directory. On Windows, put the native `claude.exe` on PATH.
- **Codex** writes `~/.codex/config.toml`. `CODEX_HOME` overrides the config directory. Codex can read `.codex/config.toml` in trusted projects, and its MCP CLI writes only the user config.
- **Gemini CLI** writes `.gemini/settings.json` in the project or `~/.gemini/settings.json` in user scope. `GEMINI_CLI_HOME` replaces the home directory in the user path. Atlas reads the Gemini trust settings before planning a project write. To trust a project, open Gemini CLI in the project and use `/permissions`. On Windows, Atlas cannot verify Gemini system settings or system defaults. For `atlas mcp add`, use `--host gemini` to let Gemini CLI decide. For a deferred removal, remove the entry in Gemini CLI. If the server executable name starts with a hyphen, give Atlas a path to it. Gemini CLI reserves `constructor`, `prototype` and `__proto__`. Atlas requires argument spellings that Gemini preserves. For example, `8080` and `007` work, while Gemini rewrites `0x10` to `16` and `1.50` to `1.5`.
- **Copilot CLI** writes `~/.copilot/mcp-config.json`. `COPILOT_HOME` overrides the config directory. Copilot CLI reads `.mcp.json` and `.github/mcp.json` in trusted repositories. Claude Code and Copilot CLI share the project `.mcp.json`.

On Windows, Atlas prefers native `codex.exe` and `copilot.exe` on PATH. It can also run a global npm installation of Codex, Gemini CLI or Copilot CLI. Put the npm global bin directory and Node.js on PATH so Atlas can run the package entry point directly.

## Check changes and remove a server

```sh
atlas sync --check --diff
atlas doctor
atlas mcp remove tools --dry-run
atlas mcp remove tools
```

`atlas sync` compares selections with the host config and applies pending changes. `atlas sync --check` exits with 3 for pending changes and 1 when a host fails. Inspection commands read host config files directly and leave servers stopped.

## Ownership and removal

Atlas keeps ownership records in `.atlas/mcp-installs.json` for the project, or in the selected home's `.atlas/mcp-installs.json`. These records stay on this machine.

Atlas removes or replaces an entry only when the config file and server name match a local record and the entry still has the recorded SHA-256. These rules apply when an entry is unowned, edited or shared:

- On a fresh clone, a matching entry in a committed `.mcp.json` appears as current and unowned. Atlas does not remove it on that machine.
- An unowned entry that differs from the selection is a conflict.
- Removing a selection leaves an edited entry in place and drops its local record.
- Atlas keeps a deselected entry while another host selected for the same server reads that config file. Atlas can update a matching entry it owns in that shared file. If the host CLI fails during that update, the entry is missing from the file until the next `atlas sync` adds it back.

### Host CLI failures

- If a host CLI fails during a write, Atlas keeps the saved selection for a later sync.
- Codex and Copilot CLI rewrite their user MCP tables during writes. Atlas checks other entries for fields the CLI could discard and names them before a write. The Codex check uses the 0.170.0 config fields. Older Codex versions may know fewer fields. Codex drops comments inside server tables when it rewrites them.
- Gemini CLI can save expanded placeholder values from other entries when it rewrites the MCP server map. Atlas refuses Gemini commands and arguments that contain environment placeholders. It also refuses Gemini add and remove operations if another entry in the same file contains a placeholder, including entries Atlas owns.
- The same file checks apply in `--dry-run`, `sync --check`, `sync --diff` and `doctor`. Atlas keeps the existing selection when every requested host refuses a change during planning.
- Atlas compares each new or replaced entry with the selection before recording ownership. A mismatch names the field and leaves the entry unrecorded.
- If the host wrote an entry before Atlas could record it, the next sync leaves a matching entry in place and reports that it is unowned.
