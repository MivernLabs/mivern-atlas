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

Use `--env` once for each variable the server needs. Set its value in the environment that starts the host. Atlas stores the variable name. Claude Code writes a reference such as `${TOOLS_TOKEN}`.

## Scope and hosts

- Use `--scope user` to select a server in an initialized personal profile.
- Add `--home <dir>` to work with a different home.
- Use `--host claude` to target only Claude Code.
- Omit `--host` to target all registered hosts in a project. In user scope, Atlas uses the profile's host list or detected hosts.
- Atlas skips unsupported default hosts. Atlas reports unsupported hosts you name as failures.

## Host support for Atlas 0.5

| Host | Scope | Environment references |
| --- | --- | --- |
| Claude Code | Project and user | Supported |
| Codex | User scope planned. The first management release reports it as unsupported. | Unsupported. The Codex CLI stores literal values. |
| Gemini CLI | Project and user planned. The first management release reports it as unsupported. | Planned |
| Copilot CLI | User scope planned. The first management release reports it as unsupported. Copilot CLI also reads the project `.mcp.json`. | Planned |
| Other Atlas hosts | Unsupported | Unsupported |

Claude Code writes `.mcp.json` in the project root or `~/.claude.json` in user scope. With `CLAUDE_CONFIG_DIR`, an ordinary user-scope run uses `.claude.json` in that directory. An explicit `--home` uses the selected home's `.claude.json`. On Windows, put the native `claude.exe` on PATH.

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
- If the host wrote an entry before Atlas could record it, the next sync leaves a matching entry in place and reports that it is unowned.
