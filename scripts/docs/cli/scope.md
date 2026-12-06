Run `list` from the project root to see configured paths, their pack pins and scoped rule files. Run `remove <path>` to remove a configured scope, or the managed output left by a scope that `atlas.json` no longer selects. Paths identify existing directories relative to the root. See [path requirements](https://docs.mivern.ai/atlas/guides/monorepo).

Atlas preserves authored text and rule files. It deletes an Atlas-created guidance file that it recorded creating. It changes `AGENTS.md` only when its Atlas section was rendered for the scope being removed and its checksum is valid. A file copied from another scope, such as `apps/api/AGENTS.md` copied into `apps/web`, stays unchanged, and the output says which scope its section belongs to. In a checkout with no records for the scope, such as a fresh clone, it deletes `AGENTS.md` when it holds only that verified section. Atlas deletes the Claude bridge only when the `AGENTS.md` next to it goes in the same command or is already absent. Then it deletes a bridge it recorded creating, or without records a bridge that holds only the generated import. While `AGENTS.md` stays, for example because it holds authored text, the bridge stays too, so Claude keeps reading that text, and the output says so. When `AGENTS.md` also holds authored text, Atlas removes its section, keeps the file and says so. A file that the checkout has records for but did not create stays. Doctor fails when an `AGENTS.md` still holds the section of a scope that `atlas.json` no longer selects. Run `atlas scope remove <path>` to remove that leftover output too. Atlas creates a scoped Claude bridge only when no supported Claude instruction file exists. If a Claude file exists, add the import yourself.

The command applies to the current project. Both `--scope` and `--home` are invalid.

For a configured `apps/web` scope, run:

```sh
atlas scope list
atlas scope list --json
atlas scope remove apps/web
```

## JSON output

`atlas scope list --json` writes an array to stdout, sorted by path. Each entry has a project-relative `path`, a `packs` array of objects with `name` and `version` strings, and a `rules` array of project-relative Markdown file paths. Atlas prints `[]` when the project has no per-path scopes.

Atlas exits with 0 on success, 1 for failures such as an invalid path or missing scope, and 2 for rejected command syntax or flags.
