`add` is the only skill subcommand. It copies one skill to host destinations and records its source and checksum. Use a pack name with optional `@version`, `alias/name`, a local folder such as `./skills/review`, or a direct HTTPS GitHub URL. Repeat the command with the same source to refresh a copy. See [manual removal](https://docs.mivern.ai/atlas/guides/install-skills#remove-a-skill-or-change-its-source) to change sources.

- `--scope project|user` defaults to the current project. Use `user` to install in a personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--host <id|all>` selects hosts and can be repeated. `all` takes precedence over individual IDs. Project scope defaults to all supported hosts. User scope defaults to the profile's `hosts` when set and otherwise detects hosts. Personal sync restores explicitly selected hosts on the machine that installed them. On another machine it installs them only when the profile pins them or Atlas detects them.
- `--name <folder>` selects one skill resource by folder name when the source is a pack. Supply it when the pack contains multiple skills. For a local directory or direct GitHub URL, the command rejects the flag with exit code 2. Pass the skill folder as the local source, or with `--path` for GitHub.
- `--ref <revision>` selects a full commit, branch or tag for a direct GitHub skill. Supply it together with `--path`.
- `--path <dir>` points to the directory containing `SKILL.md` within a direct GitHub repository. Both GitHub flags are invalid for pack and local sources.
- `--dry-run` previews installation without applying it.

```sh
atlas skill add react@1.0.0 --host codex --dry-run
```

Atlas exits with 0 on successful installation or preview, 1 for missing GitHub options, no eligible hosts, an ambiguous skill, a copy conflict or another operation error, and 2 for invalid command syntax or unsupported host IDs.
