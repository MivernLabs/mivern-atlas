Run `atlas mcp add`, `atlas mcp remove` and `atlas mcp list` in the Atlas project root. Use `--scope user` for a personal profile. Pair it with `--home <dir>` to select its home. Initialize the scope with `atlas init` first.

- `add` selects a stdio server. Put the executable and its arguments after `--`. Repeat `--host <id>` to select hosts and `--env <NAME>` to pass environment variables by reference.
- `remove` drops a selection and removes eligible entries from host configs. Atlas needs a matching local install record to remove an entry.
- `list` shows the selected servers, arguments, environment variable names and hosts. Use `--json` for a structured array.
- `--dry-run` on `add` or `remove` shows the plan and leaves the manifest and host configs untouched.
- Start each server name with an ASCII letter or digit. The remaining characters can include ASCII letters, digits, hyphens and underscores.

Atlas manages MCP servers for Claude Code and Gemini CLI in project and user scope. Codex and Copilot CLI support user scope. Codex and Gemini CLI accept selections without environment references. Gemini CLI requires a trusted folder for project writes.

Atlas skips unsupported default hosts, default writes that require an unavailable CLI and default Gemini writes when it cannot confirm project trust. Atlas still reports config conflicts and edits. Atlas reports those conditions as failures for explicitly selected hosts. A matching entry without a local record stays unowned. Removing a selection leaves any edited entry in place and clears its local record. Atlas exits with 1 if any host fails. See [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for supported hosts and ownership rules.

Run `atlas mcp serve` in an Atlas project or a subdirectory. The server exposes `explain`, `rules` and `doctor` as read-only tools and `propose_rule` for rule proposals over standard input and output. Set `--home <dir>` in the host's launch command to override the home for personal profile calls.

See [register the MCP server](https://docs.mivern.ai/atlas/guides/mcp-server) for registration commands and the [MCP reference](https://docs.mivern.ai/atlas/reference/mcp) for tool arguments and results.
