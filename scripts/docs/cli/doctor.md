Check pins, generated instructions, host configuration, size budgets and recorded skill destinations. Doctor reports missing, edited and duplicate skill copies and a missing or stale skill lock. An edit to a managed `SKILL.md` or supporting file, or a moved skill lock, fails with the next step sync gives.

Doctor reports missing, edited and conflicting MCP entries, unavailable host CLIs and unsupported hosts or scopes. It reads host configs without starting servers.

When the root, a scope or the personal profile disables pack sections, doctor checks that each entry names one section in the pinned version. Doctor warns when an entry matches no section in the pinned version, names an occurrence the version does not have, or names a repeated heading without an occurrence. Atlas ignores that entry, so every matching section stays in the guidance. For an entry that matches no heading, doctor also names the closest heading in the pinned version when one exists. The warning gives an `atlas rules enable` command that clears the entry. If the heading repeats, use `atlas rules disable` with `--occurrence` afterward to disable a specific section. Doctor also warns when Atlas renders a whole pack because removing its disabled sections would change how its kept sections render or an unclosed Markdown block prevents Atlas from checking them.

In a project, doctor also fails when a folder's `AGENTS.md` still holds the Atlas section of a scope that `atlas.json` no longer selects, and names the `atlas scope remove` command that deletes it. In a Git work tree, doctor checks the `AGENTS.md` files that `git ls-files` lists as tracked, or untracked and not ignored, so it skips ignored build output. Doctor resolves `git` from `PATH` itself and does not run a `git` inside the project. It waits up to 10 seconds. Without Git, when Git is slower, or when the project root itself is ignored, it walks the project. The walk skips folders it cannot read, links, `.git`, `.atlas`, `.agents`, `.claude` and `node_modules`. It checks hidden folders and enters nested Atlas projects, naming each folder from the outer project root, so it finds the same scopes as Git. A folder that doctor cannot read never stops its other checks.

Git mode does not see three kinds of folders. It skips ignored folders. It does not list the files of a nested repository that is not a submodule, or the files inside a submodule. Doctor also skips a path that Git lists through a link or outside the project, such as a folder replaced by a link after Git recorded it.

- `--scope project|user` checks the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--json` writes the diagnostic array to stdout. Text output aligns the check labels, shows suggested actions below their checks and ends with separate counts of failed checks, warnings and passed checks. A diagnostic may include an `action` string in JSON.

Doctor already uses the verified cache for pinned GitHub guidance. `--offline` and `--dry-run` apply to `sync`.

```sh
atlas doctor --json
```

Atlas exits with 0 when no diagnostic fails, 1 on a failed diagnostic or operation error and 2 for rejected command syntax or flags.

Doctor prints its whole report, including warning rows, on stdout. Use `atlas doctor --json` in scripts.
