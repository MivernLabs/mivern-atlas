Remove a guidance pack selection and sync. Pass the name alone or use `alias/name` for a sourced pack. Version-qualified names fail with exit code 1. Atlas also deletes the pack's entry from `disabled` in that root, scope or profile. Atlas drops the `disabled` field when no entry remains. Skills have separate selections.

- `--path <scope>` removes the selection at a specific project subdirectory. The default is the root selection. It cannot be combined with `--scope user`.
- `--scope project|user` selects the current project by default or operates on the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.

From an initialized project with `core` selected, run:

```sh
atlas remove core
```

Atlas exits with 0 on success, 1 for a missing selection, a version-qualified name or a sync failure, and 2 for rejected command syntax or flags.
