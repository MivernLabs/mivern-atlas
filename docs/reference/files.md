---
title: File locations
description: Find shared configuration, authored rules, generated output and machine-local files.
---

| Purpose | Project | Personal profile |
| --- | --- | --- |
| Guidance configuration | `atlas.json`, `atlas.lock.json` | `~/.atlas/atlas.json`, `~/.atlas/atlas.lock.json` |
| Skill configuration | `atlas.skills.json`, `atlas.skills.lock.json` | `~/.atlas/atlas.skills.json`, `~/.atlas/atlas.skills.lock.json` |
| Authored rules | `.atlas/rules/*.md` and `.atlas/scopes/<path>/*.md` | `~/.atlas/rules/*.md` |
| Generated instructions | Root and scoped `AGENTS.md` and Claude bridges | [Host instruction files](https://docs.mivern.ai/atlas/reference/hosts) |
| Installed skills | [Project skill directories](https://docs.mivern.ai/atlas/reference/hosts) | [User skill directories](https://docs.mivern.ai/atlas/reference/hosts) |
| Host MCP configs | `.mcp.json` (Claude Code and Muse Code, read by Copilot CLI), `.cursor/mcp.json`, `.gemini/settings.json` and the other project files in the host table | `~/.claude.json`, `~/.codex/config.toml`, `~/.cursor/mcp.json`, `~/.gemini/settings.json` and the other default user files in the host table ([manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers)) |
| Git attributes | `.gitattributes` | `~/.atlas/.gitattributes` |
| Ignore file | `.atlas/.gitignore` | `~/.atlas/.gitignore` |

Commit the project configuration, authored rules, `.gitattributes`, ignore file, `AGENTS.md` and Claude bridge. Commit installed skill copies under `.agents/skills/`, `.claude/skills/`, `.kiro/skills/` and any other host skill directories Atlas used. The skill manifest and lock are the shared records used to restore installs. MCP server selections live in `atlas.json`. Projects can commit the project MCP config files Atlas writes (such as `.mcp.json`, `.cursor/mcp.json` or `.gemini/settings.json`) to share host MCP configuration across machines and CI. See the host table in [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for the full list of project files. A personal profile repository contains its configuration, authored rules, `.gitattributes`, ignore file and local sources. Host outputs live outside it.

Atlas stores machine-local state in the project's `.atlas/` or the selected home's `.atlas/`. Both require a real directory.

| Under `.atlas/` | Purpose |
| --- | --- |
| `cache/` | Verified GitHub instruction content and cached catalog listings. |
| `skill-cache/` | Cached skill bundles. |
| `skill-installs.json` | Skill install receipts. |
| `mcp-installs.json` | MCP server install receipts for this machine. |
| `proposals/` | Staged rule proposals waiting for owner approval or decline. |
| `scope-installs.json` | Project scoped guidance creation records. |
| `skill-transactions/` | Skill install recovery records. |
| `skill-removals/` | Skill removal recovery records. |
| `.write-lock/`, `.skill-write-lock/` | Lock directories for operations in progress. Each holds `owner.json` with the process ID, host name, a hash of the machine identity and start time of the command that took it. A stale lock can also hold numbered `claim-*.json` files of commands that take it over. |
| `.atlas-write-lock-*/` | Locks that Atlas builds, releases or takes over, and the folders that claims take shape in. The next command that takes a lock removes the ones that crashed commands left. It removes only folders named with a UUID after that prefix. |

Atlas uses temporary `.atlas-write-*/` staging directories next to destination files. Keep them out of Git.

Paths in examples use the default home. With `--home`, substitute the selected directory for `~`.
