---
title: Exit codes and output
description: Interpret command status and use Atlas output in scripts.
---

| Code | Meaning |
| --- | --- |
| `0` | Success. Doctor warnings and informational entries also return success if no check failed. |
| `1` | An operation failed or at least one diagnostic failed. |
| `2` | Invalid arguments. |

Commands print status on stdout. Atlas writes argument and operational errors to stderr. Doctor prints its diagnostics on stdout even when it returns `1`.

`atlas doctor --json` writes an array. Each entry has `ok` (boolean), `file` (a path or check label), `message` (human-readable text) and `level`. Possible levels are `ok`, `info`, `warn` and `fail`. The `ok` field is false for failures and true for all other levels.

`atlas hosts --json` writes an array with `id`, `name`, `checked`, `detected`, `instructionFile`, `skillDirectory`, `notes` and `docs`. Unavailable paths are `null`. `checked` is the registry's host capability review date. Atlas prints ignored home override warnings for host listing on stderr.
