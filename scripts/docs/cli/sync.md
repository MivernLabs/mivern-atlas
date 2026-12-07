Reconcile generated guidance, locks, installed skills and MCP servers against saved selections. Project sync includes the root and all configured subdirectories. Personal sync uses the profile's `hosts` or detects hosts when the field is absent. Sync preserves pack versions.

- `--scope project|user` selects the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--offline` uses verified cached GitHub resources. The cache must already contain the content. By default Atlas can fetch missing GitHub content.
- `--dry-run` previews sync steps without applying them.
- `--check` exits with 3 when sync would change files. It exits with 0 when the plan is clean.
- `--diff` lists the files sync would create, change or delete. Add `--diff-text` to include available UTF-8 differences.
- `--json` writes the preview as JSON. Use it with `--check`, `--diff` or `--dry-run`.

```sh
atlas sync --check --diff
atlas sync --offline --diff --diff-text
```

All preview modes use the sync plan and leave files untouched. You can combine `--check` with `--diff` to list changes and signal them with exit code 3. Use `--dry-run` separately from those two flags. Every preview works with `--offline`.

The file list includes generated guidance, locks, local records, caches, host MCP configuration and files that skill recovery changes. It omits temporary files that sync creates and removes in the same run. Paths are relative to the project or start with `~/` for the selected home. When a personal host path is linked, Atlas shows the file it would write.

Without `--diff-text`, Atlas prints paths and actions. With it, Atlas shows available UTF-8 changes to text it owns. Guidance diffs cover the managed section, including its markers. In files that Atlas edits in part, such as `config.toml` and `.atlas/.gitignore`, the diff shows only the lines Atlas adds or removes, with no surrounding context. Binary files, text that is not valid UTF-8 and records whose contents depend on publication still appear in the file list. The output can include private rules that Atlas generated, so keep this flag out of shared CI logs.

Sync warns on stderr when guidance exceeds a targeted host's byte budget. It still writes the guidance and keeps its usual exit status. The warning names the measured files. When shortening Atlas sections can bring the total below the limit, sync lists up to three of the largest enabled pack sections with commands to disable them. If content outside the Atlas sections stays below the limit and no pack sections are available, sync lists the rules folders for the files the host counts, including `~/.atlas/rules/` with `--scope user`. If content outside the project's Atlas sections reaches the Codex limit on its own, sync names the files and shows how many bytes each contributes outside those sections. For Antigravity, sync says when the content outside the Atlas section reaches the limit in the measured file. Like doctor, sync reads the user's Codex config for the per-machine limit and warns if Codex disables project instructions. To make a project overage fail a check, include the over-budget host and every other host you use in the `hosts` list in `atlas.json` and run [doctor](https://docs.mivern.ai/atlas/reference/cli/doctor). With a `hosts` list, doctor checks budgets only for listed hosts.

JSON previews include a `budgets` array for targeted hosts. Each entry has `host`, `path`, `bytes`, `limit`, `limitSource` (`default`, `user-config` or `host-limit`), `status` (`measured`, `disabled` or `unreadable`), `over`, `files`, `inheritedOverage`, `largestSections` and `diagnostics`. The `disabled` and `unreadable` statuses mean Codex loads no project instructions. In those cases `bytes` is zero, `over` is false, and `files` and `largestSections` are empty.

File entries have `path` and `bytes`. Diagnostics have `path` and `message`. They explain why Atlas used a fallback setting or could not read guidance. Atlas lists each shared config diagnostic once. Section entries have `path`, `pack`, `heading`, `bytes` and `command`. Atlas includes `occurrence` for a repeated heading. The command is `null` if Atlas cannot quote the pack ID, heading, scope path or selected home as a shell argument.

MCP previews report each server and host. JSON previews include an `mcp` array when there are MCP results. Atlas lists the planned file changes without printing host MCP configuration contents.

Atlas aligns the guidance paths and their `updated` or `unchanged` status on stdout. It prints its operation header, elapsed time and warnings on stderr. Previews omit the header and timing. When a skill or MCP target fails, sync prints the failure on stderr in place of the elapsed time.

Atlas exits with 1 for invalid state or failed reconciliation and with 2 for rejected command syntax or flags. Both take precedence over the pending changes status. The offline example needs a warm cache when the project uses GitHub sources.

When a skill cannot load or cannot plan its install, sync still writes the guidance and changes no skill. It prints `Skill "<name>" did not sync.` with the reason on stderr for each skill that failed to load, or for the first skill whose plan failed, and exits with 1. Previews report the skill failures and exit with 1. Fix the skill and run `atlas sync` again. Guidance that sync already wrote then shows as up to date. These failures still stop sync before it writes anything: an unreadable skill state, skill selections that changed during sync, an interrupted skill record that recovery refuses, a recorded skill path that Atlas cannot resolve, a guidance path that leads into a recorded skill path, and a skill path planned before the failure that collides with guidance. When a skill step fails after Atlas wrote the guidance, sync says so and exits with 1, and the next `atlas sync` finishes the skill work.

When a `disabled` entry matches no section in the pinned version or names a repeated heading without an occurrence, sync ignores the entry. Every matching section stays in the guidance. Sync prints a warning on stderr with an `atlas rules enable` command to clear the entry, and exits with 0. If removal would change how the kept sections render or an unclosed Markdown block prevents Atlas from checking them, sync renders the whole pack and prints a warning that names the pack.

If Atlas sees edits inside its managed section, move them into authored rules and rerun `atlas sync`. See [recovery](https://docs.mivern.ai/atlas/guides/recovery) for the paths and steps.
