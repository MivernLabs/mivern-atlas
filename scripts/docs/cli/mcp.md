Run `atlas mcp add`, `atlas mcp remove` and `atlas mcp list` in the Atlas project root. Use `--scope user` for a personal profile and `--home <dir>` to select its home. Initialize the scope with `atlas init` first.

- `add` selects a stdio server. Put the executable and its arguments after `--`. Repeat `--host <id>` to select hosts and `--env <NAME>` to pass environment variables by reference.
- `remove` drops a selection and removes eligible entries from host configs. Atlas needs a matching local install record to remove an entry.
- `list` shows the selected servers, arguments, environment variable names and hosts. Use `--json` for a structured array.
- `--dry-run` on `add` or `remove` shows the plan and leaves the manifest and host configs untouched.
- For a server name starting with `-`, put the management options first. Use `atlas mcp add --host claude -- -tools -- node tools.js` to add it and `atlas mcp remove -- -tools` to remove it.

Atlas reports a failure for each conflicting, edited, unavailable or unsupported target and exits with 1 if any host fails. See [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for supported hosts and ownership rules.

Run `atlas mcp serve` in an Atlas project or a subdirectory. The server exposes `explain`, `rules` and `doctor` as read-only tools over standard input and output. Set `--home <dir>` in the host's launch command to override the home for personal profile queries.

See [register the MCP server](https://docs.mivern.ai/atlas/guides/mcp-server) for registration commands and the [MCP reference](https://docs.mivern.ai/atlas/reference/mcp) for tool arguments and results.
