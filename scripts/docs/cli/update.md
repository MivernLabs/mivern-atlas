Update selected pack pins to the latest available versions. With no pack names, Atlas updates every pin in the project or personal profile. A project update includes the root and all configured scopes. Pass pack names to limit the update to those packs.

- `--path <scope>` limits the update to a configured project scope. Do not combine `--path` with `--scope user`.
- `--dry-run` lists the checked pins and available updates without writing files.
- `--json` requires `--dry-run`. Atlas prints an array on stdout with `name`, `scope`, `from`, `to` and `bump` for each checked pin. The scope is null for project root and personal pins. The bump is `major`, `minor` or `patch`, or null when the pin is current.
- `--scope project|user` selects the project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.

```sh
atlas update --dry-run --json
atlas update core typescript
atlas update react --path apps/web
```

Atlas verifies the current pins before it previews or writes updates. Keep old versions available for this check. A GitHub catalog stays at its configured commit. Update skills separately through [skill add](https://docs.mivern.ai/atlas/reference/cli/skill).

Atlas exits with 0 if it previews or applies the update, including when all pins are current. It exits with 1 if it cannot verify or update the pins and 2 for invalid command syntax or flags.
