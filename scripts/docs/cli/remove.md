Remove a guidance pack selection and sync. Pass the name alone or use `alias/name` for a sourced pack. Version-qualified names fail with exit code 1. Atlas also deletes the pack's entry from `disabled` in that root, scope or profile. Atlas drops the `disabled` field when no entry remains. Skills have separate selections.

- `--path <scope>` removes the selection at a specific project subdirectory. The default is the root selection. It cannot be combined with `--scope user`.
- `--scope project|user` selects the current project by default or operates on the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.

From an initialized project with `core` selected, run:

```sh
atlas remove core
```

Atlas exits with 0 on success, 1 for a missing selection, a version-qualified name or a sync failure, and 2 for rejected command syntax or flags.

When a skill cannot load or cannot plan its install, Atlas still saves `atlas.json` without the pack and writes the guidance. It changes no skill, prints the next step and exits with 1. Fix the skill, then run `atlas sync` to finish. `atlas remove` now reports that the pack is not selected.

When other local pins have changed, Atlas still saves the manifest and lockfile without the removed pack. It leaves guidance and skills as they were, lists each changed pin with its remove and add commands, and exits with 1. Run every listed remove before the adds. Atlas also prints the add command for the pack it just removed.
