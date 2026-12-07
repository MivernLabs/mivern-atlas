Pass an existing file or directory. In project scope, the path must be inside an Atlas project. The path defaults to the current directory. Atlas uses the nearest ancestor with an `atlas.json` or legacy `.atlas/atlas.json`. It lists root rules and packs first, then the configured scopes that contain the path, from outermost to innermost.

Project scope lists all registered hosts by default. Use `--scope user` to inspect a personal profile and its rule files. The profile applies across paths. In user scope Atlas defaults to the profile's hosts or detects them when the profile has no `hosts` list. Repeat `--host` to select host IDs or pass `--host all` to see every registered host. Atlas inspects files for each requested host, including hosts outside the profile selection. Run `atlas hosts` for the IDs. Use `--home <dir>` with `--scope user` to select a different home.

```sh
atlas explain
atlas explain apps/web/src/index.ts --host codex --host claude
atlas explain --scope user --json
```

Atlas reads local files and verified pack caches. When a GitHub pack cache is missing, run the printed `atlas sync` command online from the project root or with the same user scope options, then retry. An explanation reads the configured pack sections and measures files currently on disk. If guidance is stale, the configured rules and pack sections can differ from the on-disk contents. Run `atlas doctor` to check for drift.

For project queries, Atlas lists inherited guidance files above the Atlas root for hosts whose parent search it supports. It shows the bytes counted for each file and their combined size. When a host's search is unknown, Atlas says so. Codex's project budget adds these ancestors to the active files inside the project. In each directory, the first regular file wins, starting with `AGENTS.override.md`, `AGENTS.md`, then any configured fallback names. Outside the Atlas root, Atlas skips ancestor symlinks that point to another folder, reports `The guidance link points to another folder.` in diagnostics and continues to the next candidate, while Codex follows those symlinks. Atlas counts zero bytes for an empty or whitespace-only winner because Codex skips its contents. An unreadable winner prevents Codex from loading project instructions.

Atlas measures the inherited files it names. If a parent `CLAUDE.md` imports `AGENTS.md`, the report counts the `CLAUDE.md` file's own bytes. Antigravity has a per-file limit. Explain and `atlas rules` use host defaults. `atlas doctor` and `atlas sync` read the Codex user config for the per-machine byte limit.

Host settings, imports and manual reads can change which files a host loads. Atlas reports the paths it supports, flags Gemini guidance that needs configuration and flags scoped files that need a manual read for hosts that do not discover them automatically. It lists installed skills with matching Atlas selections, pins and copy paths. Use `atlas doctor` to check skill integrity or find duplicate copies.

## JSON output

`--json` prints a single object on stdout. Schema 1 has the following fields:

- `schema` is `1`. `scope` is `project` or `user`.
- `root` is the absolute project root or selected home. `path` is the absolute inspected path. `folder` is the deepest matching configured scope, or `null` when no configured scope matches or in user scope.
- `groups` lists the root or profile followed by matching scopes. Each group has `folder` (relative path or `null`), `rules` (rule paths) and `packs`.
- Each pack has `name`, `version`, `source` and `sections`. A source has `kind` equal to `bundled`, `local` or `github`. Local sources add `alias` and `path`. GitHub sources add `alias`, `repository`, `path` within the repository and `commit`.
- Each section has `heading` and `enabled`. Atlas includes a 1-based `occurrence` for repeated headings. When filtering changes the remaining Markdown, Atlas renders the whole pack and reports every section as enabled.
- `hosts` lists one object per displayed host with `id`, `files`, `inheritedGuidance`, `budgets`, `skills` and `diagnostics`. Each file has `path`, `bytes`, `group` (0-based index into `groups`, or `null`), and `discovery` (`automatic`, `configuration` or `manual`). The group index identifies the configured source of an Atlas guidance target. Each diagnostic has a `path` and `message` for a file or skill path Atlas could not inspect. Atlas continues inspecting the remaining paths.
- `inheritedGuidance` on each host contains `files` (each with `path` and `bytes`) and their combined `bytes`. Paths are relative to the Atlas root. A host with a known search rule and no ancestor files reports an empty list and zero bytes. User scope and hosts with an unknown search rule report `null`.
- Each budget has `files` (paths), `bytes`, `limit` and `over`. Each skill has `name`, `path` to its `SKILL.md`, the recorded `source` and `revision` (a pinned revision or `null`). Project file paths are relative to the root. User paths use `~/` inside the selected home and absolute paths outside it.

Atlas exits with 0 for a report, even when a budget is over its limit. Operational failures exit with 1 and rejected arguments exit with 2. Failures write their messages to stderr.
