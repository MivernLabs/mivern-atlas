Run `atlas mcp add`, `atlas mcp remove` and `atlas mcp list` in the Atlas project root. Use `--scope user` for a personal profile. Pair it with `--home <dir>` to select its home. Initialize the scope with `atlas init` first.

- `add` selects a stdio server. Put the executable and its arguments after `--`. Repeat `--host <id>` to select hosts and `--env <NAME>` to pass environment variables by reference. Use `--host all` to select every host that supports MCP management in the chosen scope, including hosts whose CLI is missing. If you name an unsupported host, Atlas exits with code 2 before writing.
- `remove` drops a selection and removes eligible entries from host configs. Atlas needs a matching local install record to remove an entry.
- `list` shows the selected servers, arguments, environment variable names and hosts. Use `--json` for a structured array.
- `--dry-run` on `add` or `remove` shows the plan and leaves the manifest and host configs untouched.
- Start each server name with an ASCII letter or digit. The remaining characters can include ASCII letters, digits, hyphens and underscores.

Atlas manages Claude Code, Gemini CLI, Cursor, Kiro, Junie and Antigravity in project and user scope. Atlas manages Codex and Copilot CLI in user scope. Omit environment references for Codex, Gemini CLI, Cursor, Kiro, Junie and Antigravity. Gemini CLI requires a trusted folder for project writes.

When you omit `--host`, Atlas uses the `hosts` list in the project manifest or personal profile if it exists. Otherwise, Atlas considers all registered hosts in project scope and detected hosts in user scope. Atlas then skips unsupported targets, writes that need an unavailable CLI and Gemini project writes when Atlas cannot confirm folder trust. Atlas still reports config conflicts and edits. Atlas reports those skipped conditions as failures for explicitly selected hosts, including hosts selected with `--host all`. A matching entry without a local record stays unowned. Removing a selection leaves any edited entry in place and clears its local record. Atlas exits with 1 if any host fails. See [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for supported hosts and ownership rules.

Run `atlas mcp serve` in an Atlas project or a subdirectory. The server exposes `explain`, `rules` and `doctor` as read-only tools and `propose_rule` for rule proposals over standard input and output. Set `--home <dir>` in the host's launch command to override the home for personal profile calls.

See [register the MCP server](https://docs.mivern.ai/atlas/guides/mcp-server) for registration commands and the [MCP reference](https://docs.mivern.ai/atlas/reference/mcp) for tool arguments and results.
