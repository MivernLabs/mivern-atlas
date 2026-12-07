---
title: Exit codes and output
description: Interpret command status and use Atlas output in scripts.
---

| Code | Meaning |
| --- | --- |
| `0` | Success. Doctor warnings and informational entries also return success if no check failed. |
| `1` | An operation failed or at least one diagnostic failed. |
| `2` | Atlas rejected the command, argument count, flag or flag combination. |
| `3` | `atlas sync --check` planned file changes. |
| `129` | On macOS and Linux, SIGHUP interrupted the command. Atlas cancels active GitHub requests and releases its write locks before it exits. It writes nothing more to the terminal. |
| `130` | Ctrl+C interrupted the command or Esc closed a picker. Atlas cancels active GitHub requests and releases its write locks before it exits. |
| `143` | On macOS and Linux, SIGTERM interrupted the command. Atlas cancels active GitHub requests and releases its write locks before it exits. |

Atlas checks some argument errors after initial validation and exits with 1:

- `remove` with a version-qualified pack, or `add` or `remove` with an invalid scope path.
- `scope remove` with an invalid path, or one that is not configured and holds no leftover scoped section.
- `source add` with an invalid alias, a GitHub URL without `--ref`, or an invalid GitHub catalog path.
- `source update` on a GitHub alias without `--ref`.
- `skill update` on a named direct GitHub skill without `--ref`.
- `skill add` with missing or invalid direct GitHub options, or with GitHub options on a local or pack source.
- `skill add` with an unknown or ambiguous skill resource name.
- `skill remove` with an edited copy that Atlas created. A name with no selection, lock entry or removal record exits with 0 and reports that there is nothing to remove. A host the skill is not selected for exits with 0 and reports that the removal for it is complete.

Examples of exit code 2 include unknown commands or flags, missing operands, unsupported values for `--scope` and `--host`, `--path` on personal pack selections, and `--name` with a local directory or GitHub URL in `skill add`. `--home` without `--scope user` also returns 2 except on `hosts`, `mcp serve`, `source update` and `source remove`.

Commands print status on stdout. Pickers render on stderr. Atlas writes warnings, usage errors and operational errors to stderr. Doctor prints its whole report, including warning rows, on stdout even when it exits with `1`. Unexpected errors include the Atlas version and a link to report the issue. Set `ATLAS_DEBUG=1` to print the stack trace and its causes for an error that Atlas does not explain with its own recovery steps.

When an error has a code, Atlas prints it in square brackets at the end of the error on stderr. Include the code, such as `[unknown-scope]` or `[unexpected]`, when you search for the error or report it.

Plain text output changes in this release. Use `--json` in scripts where a command supports it. `atlas doctor --json`, `atlas explain --json`, `atlas hosts --json`, `atlas import --json`, `atlas mcp list --json`, `atlas pack validate --json`, `atlas packs --json`, `atlas rules --json`, `atlas rules disable --json`, `atlas rules enable --json`, `atlas rules proposals --json`, `atlas rules approve <id> --json`, `atlas rules decline <id> --json`, `atlas scope list --json`, `atlas skill list --json`, `atlas source list --json`, `atlas sync --check|--diff|--dry-run --json`, `atlas update --dry-run --json` and `atlas --version --json` print JSON on stdout.

Atlas decides color for stdout and stderr separately. By default it colors terminal output and leaves pipes plain. The last `--color` or `--no-color` flag wins and overrides `NO_COLOR` and `FORCE_COLOR`. Without either flag, a nonempty `NO_COLOR` takes precedence over `FORCE_COLOR`.

`sync`, `update`, `add`, `remove` and `init` print the pinned pack count, host total and elapsed time on stderr. Project guidance host totals remain 16. User guidance host totals count the hosts Atlas writes guidance for. Previews and JSON output omit the operation header and elapsed time.

Brand marks follow each stream's color decision, including forced color in pipes. Atlas prints `■` when the stream supports color and Unicode. Otherwise it prints `[atlas]`. Atlas uses Tide 400 for the square when `COLORTERM` is `truecolor` or `24bit`. Other color terminals use ANSI blue.

`atlas sync --json` with a preview flag writes an object with `status`, `changes`, `budgets` and, when there are MCP results, `mcp`. The status is `clean`, `pending` or `failed`. Each change has `path` and `action` (`create`, `change` or `delete`). With `--diff --diff-text`, a change can also include a `diff` string. `budgets` holds one entry per targeted host with its measured bytes, limit and diagnostics. `mcp` holds per-server host results when MCP selections or install records apply. If a skill failure still allows guidance planning, Atlas writes the partial list with status `failed`, prints the error on stderr and exits with 1. If planning stops before it can produce a report, Atlas prints the error on stderr and exits with 1.

`atlas doctor --json` writes an array. Each entry has `ok` (boolean), `file` (a path or check label), `message` (human-readable text) and `level`. Possible levels are `ok`, `info`, `warn` and `fail`. The `ok` field is false for failures and true for all other levels. When Atlas shows a suggested action on a separate line in text mode, the JSON entry includes it as an `action` string. Diagnostics with recovery steps include a `next` array of step strings, and an optional `why` string when present.

`atlas hosts --json` writes an array with `id`, `name`, `checked`, `detected`, `selected`, `instructionFile`, `skillDirectory`, `notes` and `docs`. `selected` is true for a host Atlas targets in the listed scope: every host in project scope, and the profile's `hosts` or the detected hosts in user scope. Unavailable paths are `null`. `checked` is the registry's host capability review date. Atlas prints ignored home override warnings for host listing on stderr.
