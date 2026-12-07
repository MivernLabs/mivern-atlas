Run from the project root to see what Atlas would render into `AGENTS.md`. Atlas lists authored rules in filename order, then packs in manifest order. It reads bundled packs, local sources and verified cached GitHub pins. If a GitHub pin is missing from the cache, run `atlas sync` online first. For a personal profile, run `atlas sync --scope user`. The rules view makes no network requests and writes no files. The command exits with code 1 if you edited the managed section in the file named in the header or in the Antigravity destination in your personal profile. It reports the edit with the same recovery steps as sync.

- `--path <scope>` shows the guidance for a configured project scope. The Codex budget follows the host's chain to the scope, including inherited files above the Atlas root. A regular `AGENTS.override.md` overrides `AGENTS.md` in its directory. Outside the Atlas root, Atlas skips ancestor symlinks that point to another folder, while Codex follows them.
- `--scope user` shows your personal rules and packs. The header shows the first guidance destination in host order. A budget line names its destination when that path differs from the header. If no selected host has a guidance destination, Atlas measures the managed section with LF line endings.
- `--home <dir>` overrides the home directory. It requires `--scope user`.
- `--json` includes every pack section. Plain output shows the first three enabled sections and every disabled section per pack. It marks a disabled section with `◯` and labels its size as not counted.

## What each size counts

Atlas counts UTF-8 bytes using the line endings sync would write. The full file size includes any bytes outside the Atlas markers, such as text you added or the trailing line ending. Each rule or pack includes its Atlas comment and the blank line before it. A pack section starts at a level-2 heading outside lists and block quotes. The heading can be a `##` line or a paragraph underlined with `---`. Atlas finds headings as Bun's CommonMark parser does, so it skips headings inside code blocks and HTML blocks. Atlas strips the `#` marks from a `##` heading and resolves backslash escapes outside code spans. Its size includes the heading, content and any line endings before the next section. For a disabled section, Atlas shows the section's own size. File sizes, pack sizes and budgets count only the bytes Atlas renders. A pack's remaining bytes cover its Atlas comments, blank lines and any text before the first section. The remaining managed bytes cover the Atlas markers, preamble, any scope index and the line ending before the closing marker.

Project budgets use the 32,768-byte Codex default and the 24,000-byte Antigravity per-file limit. The `hosts` field in `atlas.json` narrows the budgets `atlas rules` shows. When the field is absent, Atlas shows both supported budgets. Atlas uses the same project markers and filename selection as `atlas explain`. For the selected directory, Atlas counts the projected `AGENTS.md` unless a regular `AGENTS.override.md` overrides it. Antigravity reads a project scope only when you direct it to that file. The personal view shows the Antigravity per-file budget when the profile targets Antigravity. With plain output, Atlas sends over-budget warnings to stderr.

## JSON fields

- `schema` is `1` for this JSON object.
- `file` has `path`, `bytes`, `managedBytes` and `overheadBytes`. In a project, `path` starts from the project root. In a personal profile, it starts with `~/` inside the home and is absolute outside it. Atlas sets it to `null` when it has no destination. Add `overheadBytes` to the item sizes to get `managedBytes`.
- Each entry in `budgets` has `host` (`codex` or `antigravity`), `limit`, `bytes` and `files`. Each entry in `files` has `path` and `bytes`. Guidance exceeds its budget when `bytes` is greater than `limit`.
- Each entry in `items` has `kind` (`rule` or `pack`), `name`, `version` and `bytes`. For an authored rule, `name` is its source path and `version` is `null`. A pack also has `overheadBytes` and `sections`. Each section has `heading`, `bytes` and `enabled`. Atlas sets `enabled` to `false` for a section that `disabled` in `atlas.json` turns off. A section whose heading appears more than once in the pack also has a 1-based `occurrence`. Add the sizes of the enabled sections and the pack overhead to get the pack size.

## Choose sections interactively

Run `atlas rules -i` to choose which pack sections appear in guidance. Use `--path <scope>` for a configured project scope or `--scope user` for your personal profile. A checked section is enabled. Atlas numbers repeated headings in the order they appear in the pack.

Move with the arrow keys or `j` and `k`. Press Space to toggle a section. Press `a` to check all available sections in the pack under the cursor, or clear them if they are all checked. Press `i` to invert the available choices. The byte total updates as you toggle. For projects, the picker uses the same `hosts` selection as `atlas rules`. When it shows a Codex budget for a scope, the total includes the active ancestor files. For a personal profile, it shows the Antigravity budget when selected. Otherwise it shows the projected file size.

Press Enter to write the selection and sync guidance. Atlas writes nothing when the selection is unchanged. Esc or Ctrl+C cancels without writing and exits with code 130. The picker needs an interactive terminal. Use `atlas rules disable` and `atlas rules enable` in scripts.

Atlas warns about stale entries and keeps them until you clear them with `atlas rules enable`. If a stale entry names multiple sections without an occurrence, clear it before toggling those sections.

## Disable or enable a section

Run `atlas rules disable core "Spacing within functions"` to leave one section out of guidance. Run `atlas rules enable core "Spacing within functions"` to restore it. Both commands write the selection to `atlas.json` and sync guidance. A repeated request succeeds without writing. To remove an entry for a heading that has disappeared from the pinned pack, pass its stored heading and occurrence to `atlas rules enable`.

- `--occurrence <N>` selects a repeated heading by its 1-based position in the pack.
- `--path <scope>` selects a configured project scope. Use `--scope user` for your profile and `--home <dir>` to select a different home.
- `--json` prints `pack`, `version`, `heading`, `occurrence` (a number or `null`), `enabled`, `changed`, `bytes` and `file` with `path` and `bytes`. An orphaned entry has zero section bytes. Warnings go to stderr.

Use `--` before a heading that starts with a dash. Use the heading from `atlas rules --json` if plain output omits it. Shell completion offers selected packs and reads their headings from local data. For enable, it offers the stored disabled headings, including stale entries.

## Review rule proposals

Run `atlas rules proposals` to see the ID, target, reason, age and first 8 diff lines for each pending proposal. Atlas lists the oldest proposal first. Use `--json` for the full diff and the age in seconds. Atlas skips unreadable records and prints each affected path on stderr. Atlas marks a proposal stale when the current file no longer matches the base from staging or when Atlas cannot read the target. When Atlas can read the target, the diff compares the proposal with the current file.

Run `atlas rules approve <id> --dry-run` to check the base and print the full diff without writing. Run `atlas rules approve <id>` without `--dry-run` to write the rule, remove the proposal and sync guidance. If the rule changed after staging, Atlas reports `proposal-stale`. Decline the stale proposal and ask for a new one. Run `atlas rules decline <id>` to discard a pending proposal. You can also decline an unreadable record by ID if it is a regular file with a single link.

Pass `--scope user` to review personal proposals. If the MCP server used `--home <dir>`, pass the same override. Use `--json` with `approve` or `decline` to print the result as JSON. Shell completion offers pending proposal IDs for both commands. Approval JSON includes `synced: true` when guidance sync succeeds. If Atlas writes the rule and sync then fails, Atlas prints `status: "approved"` with `synced: false`, reports the failure on stderr and exits with code 1.
