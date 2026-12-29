---
title: Sync MCP servers across coding agents
description: Define stdio MCP servers once in atlas.json and sync them to Claude Code, Cursor and 14 other coding agents.
---

Each coding agent stores MCP servers in its own file and format, such as `.mcp.json` for Claude Code, `.cursor/mcp.json` for Cursor, `opencode.jsonc` for OpenCode and `~/.codex/config.toml` for Codex. Adding one server means editing several files by hand. Mivern Atlas keeps one list of MCP servers in `atlas.json` and writes it to the config file of each coding agent you select.

Atlas manages stdio MCP servers, not remote or HTTP servers, across 16 hosts: Amp, Antigravity, Claude Code, Cline, Codex, Copilot CLI, Cursor, Devin Desktop, Factory Droid, Gemini CLI, Goose, Junie, Kiro, Muse Code, OpenCode and Zed.

## Install Atlas and set your hosts

Atlas 0.5.0 needs Node.js 22 or newer. Install the CLI globally, verify the version and initialize the project root.

```sh
npm install -g @mivernlabs/atlas@0.5.0
atlas --version
atlas init
```

The [install guide](https://docs.mivern.ai/atlas/getting-started/install) also provides standalone binaries.

Add a top-level `hosts` array to `atlas.json` before adding a server so Atlas writes only your team's config files. Without `hosts`, running `atlas mcp add` without `--host` targets all 12 project-scope hosts and can write up to 11 files. For a team that uses Claude Code and Cursor, add this key next to `packs`.

```text
"hosts": ["claude", "cursor"]
```

Use host IDs from the [host reference](https://docs.mivern.ai/atlas/reference/hosts).

## Add and sync a server

Add a stdio server and pass its command after `--`.

```sh
atlas mcp add tools -- node tools.js
atlas mcp list
```

Atlas saves the selection in `atlas.json` and writes each selected host's config. With `claude` and `cursor` in project scope, Atlas writes `.mcp.json` for Claude Code and `.cursor/mcp.json` for Cursor.

For most hosts, Atlas edits the file directly and keeps the rest of the file, including comments where supported. For hosts such as Codex, Cline, Gemini CLI and Devin Desktop, Atlas runs the host CLI.

Pass `--host claude` for one host, or `--host all` for every supported host in the scope. Codex, Cline, Copilot CLI and Goose support only personal servers. For them, run `atlas init --scope user` once, then pass `--scope user` to `atlas mcp add` to select the server in your personal profile.

## Environment variables

Pass `--env TOOLS_TOKEN` to store only the variable name in `atlas.json`. Set the value in the environment that starts the host. Claude Code, Copilot CLI, Factory Droid and Muse Code support `--env`, and Goose supports it through `env_keys`. Atlas refuses `--env` for Cursor, Codex, Gemini CLI and several other hosts, so omit `--env` when targeting Cursor.

## Check, remove and protect edits

Check drift, repair configs or remove a server from the project root.

```sh
atlas sync --check --diff
atlas sync
atlas doctor
atlas mcp remove tools --dry-run
atlas mcp remove tools
```

`atlas sync --check` exits with code 3 when changes are pending. Inspection commands read config files and never start servers.

Atlas tracks what it wrote in `.atlas/mcp-installs.json`, with a SHA-256 checksum per entry. The `.atlas/.gitignore` that Atlas writes keeps that file out of Git, so each machine has its own record. Atlas replaces or removes an entry only when it matches that record. Hand edits stay in place, and Atlas reports a differing unowned entry as a conflict.

Commit `atlas.json` and project config files such as `.mcp.json` and `.cursor/mcp.json` so teammates and CI share the same servers.

## Related pages

- Read the [MCP servers guide](https://docs.mivern.ai/atlas/guides/mcp-servers) for the full host table, config paths and failure rules.
- Read the [CI guide](https://docs.mivern.ai/atlas/guides/ci) for automated checks.
- Read the [Atlas MCP server guide](https://docs.mivern.ai/atlas/guides/mcp-server) to let an agent call Atlas through `atlas mcp serve`.
