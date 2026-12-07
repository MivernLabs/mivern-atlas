Run `atlas mcp add`, `atlas mcp remove` and `atlas mcp list` in the Atlas project root. Use `--scope user` for a personal profile. Pair it with `--home <dir>` to select its home. Initialize the scope with `atlas init` first.

- `add` selects a stdio server. Put the executable and its arguments after `--`. Repeat `--host <id>` to select hosts and `--env <NAME>` to pass environment variables by reference. Use `--host all` to select every host that supports MCP management in the chosen scope, including hosts whose CLI is missing. If you name an unsupported host, Atlas exits with code 2 before writing.
- `remove` drops a selection and removes eligible entries from host configs. Atlas needs a matching local install record to remove an entry.
- `list` shows the selected servers, arguments, environment variable names and hosts. Use `--json` for a structured array.
- `--dry-run` on `add` or `remove` shows the plan and leaves the manifest and host configs untouched.
- Start each server name with an ASCII letter or digit. The remaining characters can include ASCII letters, digits, hyphens and underscores.

Atlas manages Amp, Antigravity, Claude Code, Cursor, Devin Desktop, Factory Droid, Gemini CLI, Junie, Kiro, Muse Code, OpenCode and Zed in project and user scope. Atlas manages Cline CLI, Codex, Copilot CLI and Goose in user scope. Omit `--env` for Amp, Antigravity, Cline CLI, Codex, Cursor, Devin Desktop, Gemini CLI, Junie, Kiro, OpenCode and Zed. Factory Droid and Muse Code expand the references when starting the server. Goose stores environment names as `env_keys` and reads the values when it starts the server.

| Host | Project configuration | User configuration |
| --- | --- | --- |
| Amp | `.amp/settings.json` or `.amp/settings.jsonc` | `~/.config/amp/settings.json` or `settings.jsonc` |
| Devin Desktop | `.devin/mcp_config.json` at the repository root | `~/.config/devin/mcp_config.json`, or `%APPDATA%\devin` on Windows |
| Factory Droid | `.factory/mcp.json` | `~/.factory/mcp.json` |
| Goose | | `~/.config/goose/config.yaml`, or `%APPDATA%\Block\goose\config` on Windows |
| Muse Code | `.mcp.json`, shared with Claude Code and Copilot CLI | `~/.config/muse/settings.json` |
| OpenCode | `opencode.json` or `opencode.jsonc` in the root or in `.opencode/` | `~/.config/opencode/opencode.json` or `opencode.jsonc` |
| Zed | `.zed/settings.json` | `~/.config/zed/settings.json`, or `%APPDATA%\Zed` on Windows |
| Cline CLI | | `~/.cline/data/settings/cline_mcp_settings.json`, or `CLINE_MCP_SETTINGS_PATH` |

OpenCode and Muse Code use an absolute `XDG_CONFIG_HOME` when set. Devin Desktop and Goose do too, on macOS as well, and Zed does on Linux. `GOOSE_PATH_ROOT` moves the Goose file to `<root>/config/config.yaml`. OpenCode writes the V1 MCP layout in new files and follows the layout of existing files. Amp and OpenCode require one configuration file per scope for Atlas writes. Cline CLI, Devin Desktop and Muse Code adds and removals require the corresponding executable. Gemini CLI requires a trusted folder for project writes. Muse Code loads project entries after you trust the workspace. Zed starts project servers only after you trust the worktree. Amp asks you to approve workspace MCP servers before running them. Atlas edits Zed settings and the Goose `config.yaml` itself and keeps their comments.

Atlas refuses a Goose server name with upper-case letters, a Goose `--env` name with lower-case letters, and a Goose `--env` name that Goose drops from the server environment, such as `PATH`, `NODE_OPTIONS` or `TEMP`. The `devin` CLI writes the project config at the repository root, so Atlas refuses Devin Desktop in project scope when the Atlas project sits below that root. Atlas also refuses Devin Desktop in user scope with `--home` on Windows. When a host reads another setting in place of an entry Atlas installs or keeps, `add`, `list`, `sync --check` and `atlas doctor` print a warning and the run continues. These settings are a Zed platform, channel or profile override, Devin's `.devin/mcp_config.local.json`, a Goose system or additional config file with the same extension name, and the `EXTENSIONS` environment variable for Goose.

When you omit `--host`, Atlas uses the `hosts` list in the project manifest or personal profile if it exists. Otherwise, Atlas considers all registered hosts in project scope and detected hosts in user scope. Atlas then skips unsupported targets, writes that need an unavailable CLI and Gemini project writes when Atlas cannot confirm folder trust. Atlas still reports config conflicts and edits. Atlas reports those skipped conditions as failures for explicitly selected hosts, including hosts selected with `--host all`. A matching entry without a local record stays unowned. Removing a selection leaves any edited entry in place and clears its local record. Atlas exits with 1 if any host fails. See [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for supported hosts and ownership rules.

Run `atlas mcp serve` in an Atlas project or a subdirectory. The server exposes `explain`, `rules` and `doctor` as read-only tools and `propose_rule` for rule proposals over standard input and output. Set `--home <dir>` in the host's launch command to override the home for personal profile calls.

See [register the MCP server](https://docs.mivern.ai/atlas/guides/mcp-server) for registration commands and the [MCP reference](https://docs.mivern.ai/atlas/reference/mcp) for tool arguments and results.
