Run `list` from the project root to see configured paths, their pack pins and scoped rule files. Run `remove <path>` to remove a configured scope, or the managed output left by a scope that `atlas.json` no longer selects. Paths identify existing directories relative to the root. See [path requirements](https://docs.mivern.ai/atlas/guides/monorepo).

Atlas preserves authored text and rule files. It deletes an Atlas-created guidance file or Claude bridge that it recorded creating. In a checkout with no records for the scope, such as a fresh clone, it deletes `AGENTS.md` when it holds only the verified Atlas section, and the bridge when it holds only the generated import. When `AGENTS.md` also holds authored text, Atlas removes its section, keeps the file and says so. A file that the checkout has records for but did not create stays. Doctor fails when an `AGENTS.md` still holds the section of a scope that `atlas.json` no longer selects. Run `atlas scope remove <path>` to remove that leftover output too. Atlas creates a scoped Claude bridge only when no supported Claude instruction file exists. If a Claude file exists, add the import yourself.

The command applies to the current project. Both `--scope` and `--home` are invalid.

For a configured `apps/web` scope, run:

```sh
atlas scope list
atlas scope remove apps/web
```

Atlas exits with 0 on success, 1 for failures such as an invalid path or missing scope, and 2 for rejected command syntax or flags.
