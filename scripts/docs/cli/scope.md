Run `list` from the project root to see configured paths, their pack pins and scoped rule files. Run `remove <path>` to remove a configured scope. Paths identify existing directories relative to the root. See [path requirements](https://docs.mivern.ai/atlas/guides/monorepo).

Atlas preserves authored files and removes an unchanged Atlas-created guidance file or Claude bridge when the checkout has a matching local creation record. A checkout without that record can retain the old managed block and bridge. Inspect both files and remove obsolete generated output after checking for authored content. Atlas creates a scoped Claude bridge only when no supported Claude instruction file exists. If a Claude file exists, add the import yourself.

The command applies to the current project. Both `--scope` and `--home` are invalid.

For a configured `apps/web` scope, run:

```sh
atlas scope list
atlas scope remove apps/web
```

Atlas exits with 0 on success, 1 for failures such as an invalid path or missing scope, and 2 for rejected command syntax or flags.
