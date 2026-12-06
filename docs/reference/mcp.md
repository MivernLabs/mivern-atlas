---
title: "MCP tools"
description: "Look up the inputs and outputs of the Atlas MCP tools."
---

`atlas mcp serve` exposes three read-only tools and a rule proposal tool over stdio. Atlas takes a write lock when it stages a proposal or applies an approval decision. The server supports protocol revision `2026-07-28` and clients that use the older `initialize` handshake. It reports its name as `atlas` and its version as the Atlas version.

## Tools

All tools accept an optional `scope`, either `project` (the default) or `user` for the personal profile.

| Tool | Other optional inputs | Success output |
| --- | --- | --- |
| `explain` | `path` is an existing file or directory and defaults to the launch directory. Relative paths start there. `hosts` is a nonempty array of Atlas host IDs or `all`. | The object from [`atlas explain --json`](https://docs.mivern.ai/atlas/reference/cli/explain). |
| `rules` | `path` is a configured scope path relative to the project root. It requires project scope. | The object from [`atlas rules --json`](https://docs.mivern.ai/atlas/reference/cli/rules). |
| `doctor` | None. | An object with `schema: 1` and `diagnostics`, the array from [`atlas doctor --json`](https://docs.mivern.ai/atlas/reference/cli/doctor). A failed check appears in `diagnostics` with `ok: false`. |

## Propose a rule

`propose_rule` stages a new or changed authored rule. Pass the complete Markdown file as `content` (up to 32,768 characters, with no NUL) and give the owner a `reason` (1 to 500 characters). Set `file` to a filename of up to 100 characters matching `^[A-Za-z0-9][A-Za-z0-9._-]*\.md$`. The optional `path` works like the `rules` tool's project scope path. Atlas accepts only these fields.

Atlas stores proposals in `.atlas/proposals/` for the selected project or profile. An identical pending proposal for the same file and base keeps its ID. The host can show an approval form with the target, reason and diff. See [Register the MCP server](https://docs.mivern.ai/atlas/guides/mcp-server) for host support and CLI approval.

Results include `schema: 1`, `id`, `file` and the full unified `diff` with hidden characters escaped. The `status` tells the agent what happened:

- `approved` means Atlas wrote the authored rule and removed the proposal. The `message` gives the sync command to render guidance.
- `declined` means Atlas discarded the proposal after the owner declined or answered false.
- `pending` means Atlas kept the proposal. `next.approve` and `next.decline` give the exact CLI commands. Cancellation, a missing form capability, or an answer Atlas cannot use leaves the proposal pending. A host that stops a request before Atlas replies may show a cancellation or an error instead of the pending result.

Atlas returns `proposal-target` for a disallowed rule target, `proposal-unchanged` for content the file already has and `proposal-stale` if the file changed after staging. Decline a stale proposal and ask for a fresh one. `proposal-not-found` means the proposal is no longer pending. `proposal-record` means Atlas could not read or match the record. Invalid tool arguments fail input validation.

## Results and errors

Each tool advertises an input and output schema. All tools set `idempotentHint` to `true` and `openWorldHint` to `false`. The read tools set `readOnlyHint` to `true`. `propose_rule` sets `readOnlyHint` and `destructiveHint` to `false`. Each successful result returns the same JSON object as structured content and as a JSON text block.

For expected errors, the tool returns `isError: true` and the CLI error message in a text block. The block includes the Atlas error code when one exists, or `failed` otherwise. A path outside the launch project returns `explain-path` for `explain` or `mcp-path` for `rules` and `propose_rule`. On an unexpected error, Atlas returns a generic message and logs the details to stderr.

## Scope and paths

- Atlas finds the launch project by looking upward from the working directory. It stops at the default home or the configured `--home` directory and skips legacy project discovery in either home.
- If Atlas starts outside a project, personal queries still run, and project queries return `explain-project`.
- Personal calls (`user` scope) use the default home or the directory the host passes to `atlas mcp serve --home <dir>`.
- An explicit `path` must resolve inside the launch project, including through a symbolic link.
- For project queries, `explain` uses the nearest project containing the requested path, matching the CLI. Atlas also requires that project's root to lie inside the launch project.

## Output versions

Every successful result includes a numeric `schema` field. The current value is `1`. Atlas keeps the number when adding fields. A breaking change adds a new tool name, such as `explain_v2`, beside the old tool for one minor release. Clients get time to update cached tool lists, and agents choose the version by name.
