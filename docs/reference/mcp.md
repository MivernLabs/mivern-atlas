---
title: "MCP tools"
description: "Look up the inputs and outputs of the Atlas MCP tools."
---

`atlas mcp serve` exposes three read-only tools over stdio. Atlas reads local state on every call without taking write locks or changing files. The server supports protocol revision `2026-07-28` and clients that use the older `initialize` handshake. It reports its name as `atlas` and its version as the Atlas version.

## Tools

All tools accept an optional `scope`, either `project` (the default) or `user` for personal queries.

| Tool | Other optional inputs | Success output |
| --- | --- | --- |
| `explain` | `path` is an existing file or directory and defaults to the launch directory. Relative paths start there. `hosts` is a nonempty array of Atlas host IDs or `all`. | The object from [`atlas explain --json`](https://docs.mivern.ai/atlas/reference/cli/explain). |
| `rules` | `path` is a configured scope path relative to the project root. It requires project scope. | The object from [`atlas rules --json`](https://docs.mivern.ai/atlas/reference/cli/rules). |
| `doctor` | None. | An object with `schema: 1` and `diagnostics`, the array from [`atlas doctor --json`](https://docs.mivern.ai/atlas/reference/cli/doctor). A failed check appears in `diagnostics` with `ok: false`. |

## Results and errors

Each tool advertises an input and output schema. It sets `readOnlyHint` and `idempotentHint` to `true`, and `openWorldHint` to `false`. Each successful result returns the same JSON object as structured content and as a JSON text block.

For expected errors, the tool returns `isError: true` and the CLI error message in a text block. The block includes the Atlas error code when one exists, or `failed` otherwise. A path outside the launch project returns `explain-path` for `explain` or `mcp-path` for `rules`. On an unexpected error, Atlas returns a generic message and logs the details to stderr.

## Scope and paths

- Atlas finds the launch project by looking upward from the working directory. It stops at the default home or the configured `--home` directory and skips legacy project discovery in either home.
- If Atlas starts outside a project, personal queries still run, and project queries return `explain-project`.
- Personal queries (`user` scope) read the default home or the directory the host passes to `atlas mcp serve --home <dir>`.
- An explicit `path` must resolve inside the launch project, including through a symbolic link.
- For project queries, `explain` uses the nearest project containing the requested path, matching the CLI. Atlas also requires that project's root to lie inside the launch project.

## Output versions

Every successful result includes a numeric `schema` field. The current value is `1`. Atlas keeps the number when adding fields. A breaking change adds a new tool name, such as `explain_v2`, beside the old tool for one minor release. Clients get time to update cached tool lists, and agents choose the version by name.
