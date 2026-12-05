---
title: Write and override rules
description: Add local instructions and tell agents which pack rule a local decision replaces.
---

Choose where the rule applies.

| Applies to | Author the rule in | Render from |
| --- | --- | --- |
| A whole project | `.atlas/rules/*.md` | The project root |
| A selected project directory | `.atlas/scopes/<path>/*.md` | The project root |
| Your personal profile | `~/.atlas/rules/*.md` | Any directory |

Use a regular Markdown file in the immediate rule directory. Save rule files as UTF-8. Atlas sorts filenames by character code. For example, `Z.md` comes before `a.md`. Keep root project and personal rule directories flat. Use the [monorepo guide](https://docs.mivern.ai/atlas/guides/monorepo) to configure per-path rules.

Write a condition and the action you want the agent to take. If a rule replaces a pack rule, name the pack rule and spell out the replacement. For example, if the pack's standard test instruction conflicts with your repository's workflow, give the exact command for the files the agent changes.

Render project rules and verify the result.

```sh
atlas sync
atlas doctor
```

For a personal rule, render the profile instead.

```sh
atlas sync --scope user
atlas doctor --scope user
```

Keep authored rules in Git with the appropriate [manifest and lock](https://docs.mivern.ai/atlas/concepts/configuration). If someone edited generated text directly, see [recovery](https://docs.mivern.ai/atlas/guides/recovery).

## Import existing instructions

Run `atlas import --dry-run` to see the rule files Atlas would create from existing agent instructions. Run `atlas import --apply` to create them. Review the new files, then remove only the listed lines from the sources to avoid duplicates when you sync. If Atlas reports Cursor metadata, review the rule before enabling it across the chosen scope.

Use `--path <scope>` for instructions in an existing per-path scope or `--scope user` for personal instructions. See the [import reference](https://docs.mivern.ai/atlas/reference/cli/import) for supported source files and JSON output.

## See what Atlas renders

Run `atlas rules` from the project root to see which authored rule files and packs go into `AGENTS.md`. The header shows the file size and guidance budgets.

Use `atlas rules --path apps/web` to inspect a configured scope. The Codex budget sums the active instruction files from the root to that directory. Use `atlas rules --scope user` to inspect your personal profile. Plain output shows the first three enabled sections and every disabled section per pack. Add `--json` to see every section. The [CLI reference](https://docs.mivern.ai/atlas/reference/cli/rules) explains what each byte count includes.

## Leave out a pack section

When a section does not apply, disable it and check the result.

```sh
atlas rules disable core "Spacing within functions"
atlas rules
```

Atlas stores the change in `atlas.json` and syncs the guidance. Run `atlas rules enable core "Spacing within functions"` to restore the section. Use `--path apps/web` for a configured scope or `--scope user` for your personal profile. If the pack repeats a heading, use `--occurrence` to choose the one you want.

If `atlas rules -i` cannot prompt, as with `--json` or without an interactive terminal, Atlas prints `atlas rules disable` and `atlas rules enable` steps with the same scope options, including `--home` or `--path`.

When sync or doctor reports a stale disabled heading, it prints an `atlas rules enable` command with the same `--path`, `--scope` and `--home` options. Atlas quotes its arguments for PowerShell on Windows and for POSIX shells elsewhere. On Windows, if an argument holds a control or hidden character, Atlas prints no command and names the manifest to edit. On macOS and Linux, Atlas prints no command for an argument with a NUL character or a trailing line break, and names the manifest to edit.

If sync or doctor reports a stale disabled heading that starts with `-`, keep the quoted `"--"` before the heading in the printed command. It tells Atlas to read the heading as an argument.
