Select a [bundled pack](https://docs.mivern.ai/atlas/packs), an `alias/name` from a registered source or a local versioned descriptor ending in `.json`. Atlas updates the manifest and syncs guidance immediately. If you omit `@version`, Atlas keeps an existing pin or selects the latest available version for a new selection.

- `--path <scope>` selects an existing subdirectory for project rules. Omit it to select at the root. It cannot be combined with `--scope user`.
- `--scope project|user` selects the profile. It defaults to the current project.
- `--home <dir>` overrides the home. It requires `--scope user`.

```sh
atlas add react@1.0.0
```

When a pack includes a skill, Atlas can print the command to install it. Duplicate source warnings go to stderr.

Atlas exits with 0 on success, 1 if it cannot resolve or apply the selection and 2 for rejected command syntax or flags.
