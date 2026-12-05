Run `atlas pack validate [<dir>]` before publishing a local catalog. Pass the directory containing the pack folders, or run the command from that directory. Atlas checks every descriptor version, the instructions and skill trees it references, and legacy versioned Markdown packs.

Atlas reads the catalog without writing files or registering a source. It exits with 0 when the catalog passes, 1 when validation finds a problem and 2 for invalid syntax. Without `--json`, Atlas prints the success summary on stdout and warnings and problems on stderr. Atlas skips dot-folders and files without a versioned pack filename. A misnamed folder with versioned pack files produces one warning. The catalog must contain at least one versioned pack in a correctly named folder to pass.

Use `--json` for CI. Atlas writes one object on stdout for exit codes 0 and 1. It contains these fields.

- `catalog` holds the absolute catalog directory.
- `packs` lists each pack version with `path`, `name` and `version`. Atlas takes the name and version from the folder and filename, even when it cannot read the descriptor.
- `skills` lists each skill entry that passes the descriptor's resource-entry checks, with its `descriptor`, `path` and `name`. The name is `null` when Atlas cannot read it from valid skill front matter.
- `diagnostics` lists each problem with a `path`, `message` and `fix`. An empty array indicates success.
- `warnings` lists nonblocking findings with the same fields as diagnostics.

Pack, skill, descriptor and diagnostic paths are relative to the catalog. A diagnostic about the catalog itself uses `.`.

```sh
atlas pack validate
atlas pack validate ./packs --json
```
