`add` copies one skill to host destinations and records its source and checksum. Use a pack name with optional `@version`, `alias/name`, a local folder such as `./skills/review`, or a direct HTTPS GitHub URL. Repeat the command with the same source to refresh a copy.

`remove` takes the `name` from the skill's `SKILL.md`. It removes the selection, the lock entry and the local install records, and deletes the installed copies that Atlas created and that match the pin. It refuses to delete an edited copy. It keeps every folder Atlas adopted, as its `.atlas-skill.json` marker or this machine's install record shows, and the skill's own source folder or a folder that contains it. From those it removes only the marker Atlas added, and the output names each kept folder. When the lock entry is missing or stale, the command removes the selection and the lock entry and keeps every copy. It removes the marker from an adopted copy, so a later `skill add` adopts the folder again, and names each copy it could not verify. With `--host`, it keeps the selection for the other hosts and deletes only the copies no remaining host reads, also when one host's skill folder links to another's. The next `sync`, `skill add` or `skill remove` in that scope finishes an interrupted removal after it repeats the ownership checks, and a rerun of the same removal reports success. To change sources, remove the skill and add it again. See [remove a skill](https://docs.mivern.ai/atlas/guides/install-skills#remove-a-skill-or-change-its-source).

- `--scope project|user` defaults to the current project. Use `user` for a personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--host <id|all>` selects hosts and can be repeated. `all` takes precedence over individual IDs. Project scope defaults to all supported hosts. User scope defaults to the profile's `hosts` when set and otherwise detects hosts. Personal sync restores explicitly selected hosts on the machine that installed them. On another machine it installs them only when the profile pins them or Atlas detects them. For `remove`, the option selects the hosts to remove, and `all` removes the whole skill. `remove` rejects `--host` when the skill's lock entry is missing or stale.
- `--name <folder>` applies to `add` and selects one skill resource by folder name when the source is a pack. Supply it when the pack contains multiple skills. For a local directory or direct GitHub URL, the command rejects the flag with exit code 2. Pass the skill folder as the local source, or with `--path` for GitHub.
- `--ref <revision>` selects a full commit, branch or tag for a direct GitHub skill. Supply it together with `--path`.
- `--path <dir>` points to the directory containing `SKILL.md` within a direct GitHub repository. Both GitHub flags are invalid for pack and local sources.
- `--dry-run` previews installation or removal without applying it.

```sh
atlas skill add react@1.0.0 --host codex --dry-run
atlas skill remove remote-data-ownership --dry-run
```

Atlas exits with 0 on successful installation, removal or preview, 1 for missing GitHub options, no eligible hosts, an ambiguous skill, a copy conflict, an unknown skill name, an edited copy or another operation error, and 2 for invalid command syntax or unsupported host IDs.
