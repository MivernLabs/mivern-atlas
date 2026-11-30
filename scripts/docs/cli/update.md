Update selected pack pins to the latest available versions. With no pack names, Atlas updates every pin in the project or personal profile. A project update includes the root and all configured scopes. Pass pack names to limit the update to those packs.

- `--path <scope>` limits the update to a configured project scope. Do not combine `--path` with `--scope user`.
- `-i` or `--interactive` opens the update picker. Patch and minor updates start checked. Major updates start unchecked. Press Enter to apply the checked updates. Atlas lists the remaining updates under Held back.
- `--dry-run` lists the checked pins and available updates without writing files.
- `--json` requires `--dry-run`. Atlas prints an array on stdout with `name`, `scope`, `from`, `to` and `bump` for each checked pin. The scope is null for project root and personal pins. The bump is `major`, `minor` or `patch`, or null when the pin is current.
- A preview reports disabled entries that do not resolve in the new version and numbered entries that match a new version with a different number of sections under that heading. In text, Atlas lists each note on its own line below the pack row. A JSON row with affected entries includes `disabled` with `missing`, `ambiguous` and `shifted` arrays. Each entry has its stored `heading` and an `occurrence` of null or a 1-based index. Atlas warns on stderr after applying the update.
- `--scope project|user` selects the project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.

```sh
atlas update -i
atlas update --dry-run --json
atlas update core typescript
atlas update react --path apps/web
```

The picker needs an interactive terminal. In scripts, run `atlas update` with optional pack names. Preview changes with `atlas update --dry-run --json`. Esc or Ctrl+C in the picker cancels without writing. After you press Enter, Atlas finishes the write. If `atlas.json` changes while the picker is open, run `atlas update -i` again.

Atlas verifies the current pins before it previews or writes updates. Keep old versions available for this check. A GitHub catalog stays at its configured commit. Update skills separately through [skill add](https://docs.mivern.ai/atlas/reference/cli/skill).

Atlas exits with 0 if it previews or applies the update, including when all pins are current. It exits with 1 if it cannot verify or update the pins. It exits with 2 for invalid syntax, flags or an unavailable terminal. It exits with 130 if you cancel the picker.
