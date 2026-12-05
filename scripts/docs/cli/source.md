Use `add` to register a local pack catalog or GitHub repository under an alias. An alias starts with a lowercase letter and uses lowercase letters, digits and hyphens. Select packs from the catalog later by passing `alias/name` to `atlas add`. Existing GitHub aliases cannot be registered again. See [credentials for private repositories](https://docs.mivern.ai/atlas/guides/github-sources) and [updating a GitHub catalog](https://docs.mivern.ai/atlas/guides/update-packs).

- `--ref <revision>` selects a GitHub branch, tag or commit. It is required for GitHub. Atlas resolves it to a full commit SHA.
- `--path <dir>` selects the repository-relative catalog directory on GitHub. The default is the repository root. Use a local directory operand by itself for local catalogs.
- `--scope project|user` registers a source in the current project by default or in the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.

```sh
atlas source add team ./team-packs
```

Atlas sends personal source portability warnings to stderr. It also warns when it registers a GitHub address without `https://` as a missing local path.

Atlas exits with 0 on success, 1 for an existing alias, missing GitHub ref, invalid source or operation failure, and 2 for rejected command syntax or flags.

Start a GitHub URL with `https://`. If a path like `github.com/acme/guidance` has no local directory, Atlas registers it as a local path and prints a warning. To register the GitHub catalog, use a new alias, the full URL and `--ref`.
