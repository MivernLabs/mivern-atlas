List the latest versions of bundled packs and packs from configured local and GitHub sources. Atlas shows the descriptor's description when present. Otherwise, it uses the introductory paragraph or, if there is none, the pack title. It marks packs selected for the target, including packs pinned to an older version.

- `--path <scope>` shows selections for one existing project directory. By default, Atlas shows selections at the project root. Do not combine `--path` with `--scope user`.
- `--scope project|user` shows selections for the current project by default or your personal profile.
- `--home <dir>` overrides the home directory. It requires `--scope user`.
- `--json` prints an array sorted by pack name. Each entry contains `name`, `version`, `description` (a string or null) and `selected` (a boolean).
- `--offline` reads bundled and local packs as usual. For GitHub sources, Atlas lists only locked pins for the current commit that it can verify in the cache. Atlas uses the cached instructions for their descriptions. Atlas prints the offline notice on stderr when you have a GitHub source.

You can list bundled packs before running `atlas init`. Atlas caches each online GitHub catalog listing by commit. For API reads, a cold listing needs the complete recursive repository tree and an archive that stays within 64 MiB before and after decompression. For Git reads, Atlas checks that the fetched pack and the expanded catalog files each stay within 64 MiB. Git also fetches the snapshot to verify a tag or exact SHA, so registration can hit the limit before listing packs. Skill fetches have the same limits. Atlas skips individual packs with missing files or invalid descriptors and prints the warnings on stderr.

```sh
atlas packs
atlas packs --offline --json
```
