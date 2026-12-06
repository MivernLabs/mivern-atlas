---
title: "MCP tools"
description: "Look up the inputs and outputs of the Atlas MCP tools."
---

`atlas mcp serve` exposes three read-only tools over stdio. It supports protocol revision `2026-07-28` and clients that use the older `initialize` handshake. The server reports its name as `atlas` and its version as the Atlas version.

## Scope and paths

All tools accept an optional `scope`, either `project` (the default) or `user`. Atlas finds the launch project by looking upward from the working directory. It stops at the default home or the configured `--home` directory and skips legacy project discovery in either home. If Atlas starts outside a project, personal queries can still run, and project queries return `explain-project`.

An explicit `path` must resolve inside the launch project, including when it passes through a symbolic link. For project queries, `explain` uses the nearest project containing the requested path, just as the CLI does. Atlas also requires that project's root to lie inside the launch project. Personal queries read the default home or the directory passed to `atlas mcp serve --home <dir>` by the host. Atlas reads local state on every call without taking write locks or changing files.

## Tools

| Tool | Other optional inputs | Success output |
| --- | --- | --- |
| `explain` | `path` is an existing file or directory and defaults to the launch directory. Relative paths start there. `hosts` is a nonempty array of Atlas host IDs or `all`. | The object from [`atlas explain --json`](https://docs.mivern.ai/atlas/reference/cli/explain). |
| `rules` | `path` is a configured scope path relative to the project root. It requires project scope. | The object from [`atlas rules --json`](https://docs.mivern.ai/atlas/reference/cli/rules). |
| `doctor` | | An object with `schema: 1` and `diagnostics`, the array from [`atlas doctor --json`](https://docs.mivern.ai/atlas/reference/cli/doctor). A failed check appears in `diagnostics` with `ok: false`. |

Each tool advertises an input and output schema and sets `readOnlyHint` and `idempotentHint` to `true` and `openWorldHint` to `false`. Each successful result carries the same JSON object as structured content and as a JSON text block.

For expected errors the tool returns `isError: true` and the CLI error message in a text block. The block includes the Atlas error code when one exists and `failed` otherwise. A path outside the launch project produces `explain-path` for `explain` or `mcp-path` for `rules`. On an unexpected error Atlas returns a generic message and logs the details to stderr.

## Output versions

Every successful result includes a numeric `schema` field. The current value is `1`. Atlas keeps the number when adding fields. A breaking change uses a new tool name such as `explain_v2` and ships beside the old tool for one minor release. This gives clients time to update cached tool lists and lets agents choose the version by name.
