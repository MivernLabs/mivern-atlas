Check pins, generated instructions, host configuration, size budgets and recorded skill destinations. Doctor reports missing, edited and duplicate skill copies and a missing or stale skill lock. An edit to a managed `SKILL.md` or supporting file, or a moved skill lock, fails with the next step sync gives.

When guidance exceeds a host's byte budget, doctor reports the measured bytes, limit and files. When shortening Atlas sections can bring the total below the limit, doctor lists up to three of the largest enabled pack sections and gives commands to disable them. If content outside the Atlas sections stays below the limit and no pack sections are available, doctor lists the rules folders for the files the host counts. Project results can include `.atlas/rules/` and each measured scope's rules folder. With `--scope user`, doctor points to `~/.atlas/rules/`. When content outside the project's Atlas sections reaches the Codex limit on its own, doctor names the files and shows how many bytes each contributes outside those sections. For Antigravity, doctor says when the content outside the Atlas section reaches the limit in the measured file.

In a project, `hosts` in `atlas.json` selects the budget checks at the root and in each configured scope. Include every host you use when you add the list. Doctor fails if guidance exceeds the budget of a listed host. Omit `hosts` to check every registered host with a supported budget and report overages as warnings. In a personal profile, doctor fails on overages for listed hosts, or for detected hosts when the profile omits `hosts`. Atlas checks each rendered Antigravity file against 24,000 bytes. The [Antigravity rules reference](https://antigravity.google/docs/rules/#size-limits-and-token-budgets) explains that the host applies its limit after expanding includes. Atlas measures the rendered file.

Codex limits the whole project instruction chain, including inherited files above the Atlas root. Atlas reads the per-machine `project_doc_max_bytes` from `$CODEX_HOME/config.toml` or `~/.codex/config.toml`. If the value is missing, unreadable or invalid, Atlas uses 32,768 bytes. A zero value disables project instructions in Codex. Doctor reports that as a warning. Atlas honors integers up to JavaScript's largest safe integer, 9,007,199,254,740,991. If the file contains an integer outside JavaScript's safe range, Atlas uses the defaults for the entire file, including its project root markers and fallback filenames.

Codex may apply other settings when a user launches a session. Atlas reads the budget from the user config alone. The [Codex 0.170.0 configuration loader](https://github.com/openai/codex/blob/rust-v0.170.0/codex-rs/config/src/loader/mod.rs) also reads system `/etc/codex/config.toml`, managed and cloud configuration, profile files, trusted project configuration and `-c` launch flags. Atlas can still read fallback filenames from trusted project layers when it measures the chain.

Outside the Atlas project root, Atlas skips ancestor guidance symlinks that point to another folder and records `The guidance link points to another folder.` on the Codex budget entry. Because Atlas continues to the next candidate in that directory while Codex follows symlinks, Codex can load a larger ancestor file than Atlas counts. That diagnostic stays informational on the budget row in `doctor` unless the measured chain exceeds the limit, and `sync` prints it as a warning.

Doctor reports missing, edited and conflicting MCP entries, unavailable host CLIs and unsupported hosts or scopes. It reads host configs without starting servers.

When the root, a scope or the personal profile disables pack sections, doctor checks that each entry names one section in the pinned version. Doctor warns when an entry matches no section in the pinned version, names an occurrence the version does not have, or names a repeated heading without an occurrence. Atlas ignores that entry, so every matching section stays in the guidance. For an entry that matches no heading, doctor also names the closest heading in the pinned version when one exists. The warning gives an `atlas rules enable` command that clears the entry. If the heading repeats, use `atlas rules disable` with `--occurrence` afterward to disable a specific section. Doctor also warns when Atlas renders a whole pack because removing its disabled sections would change how its kept sections render or an unclosed Markdown block prevents Atlas from checking them.

In a project, doctor also fails when a folder's `AGENTS.md` still holds the Atlas section of a scope that `atlas.json` no longer selects, and names the `atlas scope remove` command that deletes it. In a Git work tree, doctor checks the `AGENTS.md` files that `git ls-files` lists as tracked, or untracked and not ignored, so it skips ignored build output. Doctor resolves `git` from `PATH` itself and does not run a `git` inside the project. It waits up to 10 seconds. Without Git, when Git is slower, or when the project root itself is ignored, it walks the project. The walk skips folders it cannot read, links, `.git`, `.atlas`, `.agents`, `.claude` and `node_modules`. It checks hidden folders and enters nested Atlas projects, naming each folder from the outer project root, so it finds the same scopes as Git. A folder that doctor cannot read never stops its other checks.

Git mode does not see three kinds of folders. It skips ignored folders. It does not list the files of a nested repository that is not a submodule, or the files inside a submodule. Doctor also skips a path that Git lists through a link or outside the project, such as a folder replaced by a link after Git recorded it.

- `--scope project|user` checks the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--json` writes the diagnostic array to stdout. Text output aligns the check labels, shows suggested actions below their checks and ends with separate counts of failed checks, warnings and passed checks. A diagnostic may include an `action` string, a `next` array of recovery steps and an optional `why` string in JSON.

Doctor already uses the verified cache for pinned GitHub guidance. `--offline` and `--dry-run` apply to `sync`.

```sh
atlas doctor --json
```

Atlas exits with 0 when no diagnostic fails, 1 on a failed diagnostic or operation error and 2 for rejected command syntax or flags.

Doctor prints its whole report, including warning rows, on stdout. Use `atlas doctor --json` in scripts.
