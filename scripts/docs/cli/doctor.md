Check pins, generated instructions, host configuration, size budgets and recorded skill destinations. Doctor reports missing, edited and duplicate skill copies and a missing or stale skill lock. An edit to a managed `SKILL.md` or supporting file, or a moved skill lock, fails with the next step sync gives.

In a project, doctor also fails when a folder's `AGENTS.md` still holds the Atlas section of a scope that `atlas.json` no longer selects, and names the `atlas scope remove` command that deletes it. In a Git work tree, doctor checks the `AGENTS.md` files that `git ls-files` lists as tracked, or untracked and not ignored, so it skips ignored build output. Without Git, or when the project root itself is ignored, it walks the project. The walk skips folders it cannot read, links, `.git`, `.atlas`, `.agents`, `.claude` and `node_modules`, and it does not enter a nested folder with its own `atlas.json`. It still checks hidden folders and the `AGENTS.md` of a nested Atlas project, since both can be scopes. A folder that doctor cannot read never stops its other checks.

- `--scope project|user` checks the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--json` writes the diagnostic array to stdout. The default output has one text line per diagnostic.

Doctor already uses the verified cache for pinned GitHub guidance. `--offline` and `--dry-run` apply to `sync`.

```sh
atlas doctor --json
```

Atlas exits with 0 when no diagnostic fails, 1 on a failed diagnostic or operation error and 2 for rejected command syntax or flags.
