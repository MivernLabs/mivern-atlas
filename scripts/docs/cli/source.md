Use `add` to register a local pack catalog or GitHub repository under an alias. An alias starts with a lowercase letter and uses lowercase letters, digits and hyphens. Select packs from the catalog with `atlas add alias/name`. For GitHub, pass an HTTPS URL and `--ref`. Atlas resolves the branch, tag or full commit SHA to a commit. Use `--path <dir>` if the catalog is below the repository root. See [credentials for private repositories](https://docs.mivern.ai/atlas/guides/github-sources).

Use `list` to read configured aliases offline. With `--json`, Atlas prints an array sorted by `alias`. Each row has a `kind` and fields for that kind.

- `local` rows have `path`, the stored catalog path.
- `github` rows have `repo`, the resolved commit in `ref` and an optional repository-relative `path`.
- `split` rows have `guidance` and `skills`, the stored local paths for a catalog whose packs and skills read different folders.

Use `update` to move a GitHub catalog. Pass `--ref` each time. Atlas checks the guidance pack versions selected in the root and each per-path scope, plus the skills selected from that alias. The new commit must provide the same pinned content. Atlas reports each missing or changed pin before writing anything. On success Atlas saves the new commit and syncs the guidance lock and cache. Atlas updates the selected scope's skill lock to record the new commit. Existing copies retain their ownership markers and checksums. A project source can also serve skills selected in your personal profile. Atlas verifies those pins and leaves the personal profile files alone. Sync can restore those personal pins from the new commit when the skill version, source and bundle match. The same verification lets sync restore a skill if an interrupted source publish left its lock at the old commit. Preview with `--dry-run`. For a local catalog, `source update` reports that the source reads a local folder. Use `atlas update` to advance its pack pins.

Use `remove` to unregister an alias. Atlas refuses while any selection uses it and prints the removal steps. Removing the alias only edits the manifest.

```sh
atlas source add team ./team-packs
atlas source list
atlas source update team --ref main --dry-run
atlas source update team --ref main
atlas source remove team
```

All forms accept `--scope project|user` and `--home <dir>`. Atlas defaults to project scope. For project `update` and `remove`, `--home` chooses which personal profile Atlas checks for selections from the project. For `add` and `list`, the home override requires `--scope user`.

Atlas exits with 0 on success, 1 for an unknown alias, an alias that already exists for `add`, an alias still in use for `remove`, a missing or changed pin, or another operation failure, and 2 for invalid syntax or flags. For `source update`, GitHub sources without `--ref` return 1. Local sources with `--ref` return 2.

Start a GitHub URL with `https://`. If a path like `github.com/acme/guidance` has no local directory, Atlas registers it as a local path and prints a warning. To register the GitHub catalog, use a new alias, the full URL and `--ref`. Atlas sends personal source portability warnings to stderr.
