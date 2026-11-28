Check pins, generated instructions, host configuration, size budgets and recorded skill destinations. Doctor reports missing and duplicate skill copies. Use `atlas sync --dry-run` as a separate check for edits in a managed `SKILL.md` or supporting file and for a moved skill lock. Doctor can pass in both cases.

- `--scope project|user` checks the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--json` writes the diagnostic array to stdout. The default output has one text line per diagnostic.

Doctor already uses the verified cache for pinned GitHub guidance. `--offline` and `--dry-run` apply to `sync`.

```sh
atlas doctor --json
```

Atlas exits with 0 when no diagnostic fails, 1 on a failed diagnostic or operation error and 2 for rejected command syntax or flags.
