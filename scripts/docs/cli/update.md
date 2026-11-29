Validate existing guidance pins, then update them to the latest available versions in the configured sources. Project updates include root and nested packs. A GitHub catalog stays at its configured commit. Keep old versions available so Atlas can verify the current pins first. Update skills separately through [skill add](https://docs.mivern.ai/atlas/reference/cli/skill).

- `--scope project|user` selects the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.

This command accepts neither `--dry-run` nor `--offline`.

```sh
atlas update
```

When pins change, Atlas lists the old and new versions, the size of the version bump and a summary of the guidance changes.

Atlas exits with 0 if it updates or all pins are current, 1 if it cannot verify or update the pins and 2 for rejected command syntax or flags.

`atlas update` does not take `--json`. Use `--json` with `atlas doctor` and `atlas hosts`.
