---
title: "MCP tools"
description: "Look up the inputs and outputs of the Atlas MCP tools."
---

`atlas mcp serve` exposes three read-only tools and a rule proposal tool over stdio. Atlas takes a write lock when it stages a proposal or applies an approval decision. The server supports protocol revision `2026-07-28` and clients that use the older `initialize` handshake. It reports its name as `atlas` and its version as the Atlas version.

## Tools

All tools accept an optional `scope`, either `project` (the default) or `user` for the personal profile.

| Tool | Other inputs | Success output |
| --- | --- | --- |
| `explain` | `path` is an existing file or directory and defaults to the launch directory. Relative paths start there. `hosts` is a nonempty array of Atlas host IDs or `all`. | The object from [`atlas explain --json`](https://docs.mivern.ai/atlas/reference/cli/explain). |
| `rules` | `path` is a configured scope path relative to the project root. It requires project scope. | The object from [`atlas rules --json`](https://docs.mivern.ai/atlas/reference/cli/rules). |
| `doctor` | None. | An object with `schema: 1` and `diagnostics`, the array from [`atlas doctor --json`](https://docs.mivern.ai/atlas/reference/cli/doctor). A failed check appears in `diagnostics` with `ok: false`. |
| `propose_rule` | `file`, `content` and `reason` are required. Optional `path` selects a configured project scope. | The proposal result with status `approved`, `declined` or `pending`. |

## Propose a rule

`propose_rule` stages one new or revised authored rule. Pass the complete Markdown file in `content` (up to 32,768 characters including the final line ending, no NUL character and at least one non-whitespace character). Atlas adds a final line ending when `content` lacks one. Pass a `reason` of 1 to 500 characters for the owner. Set `file` to a filename of up to 100 characters matching `^[A-Za-z0-9][A-Za-z0-9._-]*\.md$`. The optional `path` selects a configured project scope, as in `rules`. Atlas rejects unknown fields.

Atlas stores proposals in `.atlas/proposals/` for the selected project or profile. When staging a new proposal, Atlas also creates or updates `.atlas/.gitignore` (or `~/.atlas/.gitignore` in user scope) if any machine-local ignore entry, such as `/proposals/` or `/mcp-installs.json`, is missing. That ignore file update stays in place even if the owner later declines the proposal. If a pending proposal already exists for the same target, base and content, Atlas reuses its ID. The host can show an approval form with the target, reason and up to 8,000 characters of the diff. When the diff is longer, the form reports how many lines it omitted and gives the `--dry-run` command for the full diff. Approval then requires the CLI. See [Register the MCP server](https://docs.mivern.ai/atlas/guides/mcp-server) for host support and CLI approval.

Results include `schema: 1`, `id`, `file` and the full unified `diff` with hidden characters escaped. The `status` field tells the agent what happened:

- `approved` means Atlas wrote the authored rule and removed the proposal. The `message` field gives the sync command to render guidance.
- `declined` means Atlas discarded the proposal after the owner submitted the form with `approve: false`.
- `pending` means Atlas kept the proposal. `next.approve` and `next.decline` give the CLI commands. The `message` tells the agent to ask the owner to preview and decide the proposal in the CLI. Atlas returns `pending` when the diff exceeds the form limit, the host lacks form elicitation, the host cancels or declines the form, or the host returns an answer Atlas cannot parse. If the host stops the request before Atlas replies, the host may report a cancellation or error.

The approval form expires after 10 minutes. Use the CLI commands after that. On `2025-11-25`, Atlas returns `pending` when its elicitation request times out. On `2026-07-28`, the SDK rejects expired approval state with `InvalidParams` before the tool runs. The proposal stays pending.

| Atlas error code | Meaning |
| --- | --- |
| `explain-project` | Atlas could not find a launch project. |
| `mcp-path` | The path resolves outside the launch project, or the request passed a path with user scope. |
| `missing-atlas` | The selected project or home lacks a `.atlas` directory. |
| `write-lock-held` | Another Atlas operation holds the write lock. |
| `proposal-target` | The target is disallowed, its scope is uninitialized, or its existing contents cannot be read as UTF-8. |
| `proposal-empty` | The proposed content is empty or contains only whitespace. |
| `proposal-content` | The proposed content exceeds the character limit after Atlas appends the final line ending. |
| `proposal-unchanged` | The target already contains the proposed content. |
| `proposal-stale` | The target changed after staging. Decline the proposal and ask for a fresh one. |
| `proposal-not-found` | The proposal is no longer pending. |
| `proposal-record` | Atlas could not read, create or match the proposal record. |
| `failed` | The filesystem or another operation failed without a more specific Atlas error code. |

Invalid tool arguments fail input validation.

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
