Run from the project root to see what Atlas would render into `AGENTS.md`. Atlas lists authored rules in filename order, then packs in manifest order. It reads bundled packs, local sources and verified cached GitHub pins. If a GitHub pin is missing from the cache, run `atlas sync` online first. For a personal profile, run `atlas sync --scope user`. The rules view makes no network requests and writes no files. The command exits with code 1 if you edited the managed section in the file named in the header or in the Antigravity destination in your personal profile. It reports the edit with the same recovery steps as sync.

- `--path <scope>` shows the guidance for a configured project scope. The Codex budget includes the active instructions at each level from the root to the scope. A nonempty `AGENTS.override.md` overrides `AGENTS.md` in its directory.
- `--scope user` shows your personal rules and packs. The header shows the first guidance destination in host order. A budget line names its destination when that path differs from the header. If no selected host has a guidance destination, Atlas measures the managed section with LF line endings.
- `--home <dir>` overrides the home directory. It requires `--scope user`.
- `--json` includes every pack section. Plain output shows the first three sections per pack.

## What each size counts

Atlas counts UTF-8 bytes using the line endings sync would write. The full file size includes any bytes outside the Atlas markers, such as text you added or the trailing line ending. Each rule or pack includes its Atlas comment and the blank line before it. A pack section starts at a `##` heading outside HTML comments and fenced code blocks. Its size includes the heading, content and any line endings before the next section. A pack's remaining bytes cover its Atlas comment, blank lines and any text before the first section. The remaining managed bytes cover the Atlas markers, preamble, any scope index and the line ending before the closing marker.

Project budgets use the 32,768-byte Codex default and the 24,000-byte Antigravity per-file limit. Atlas counts existing active files in ancestor directories for the Codex chain. For the selected directory, Atlas counts the projected `AGENTS.md` unless a nonempty `AGENTS.override.md` overrides it. Antigravity reads a project scope only when you direct it to that file. The personal view shows the Antigravity per-file budget when the profile targets Antigravity. With plain output, Atlas sends over-budget warnings to stderr.

## JSON fields

- `file` has `path`, `bytes`, `managedBytes` and `overheadBytes`. In a project, `path` starts from the project root. In a personal profile, it starts with `~/` inside the home and is absolute outside it. Atlas sets it to `null` when it has no destination. Add `overheadBytes` to the item sizes to get `managedBytes`.
- Each entry in `budgets` has `host` (`codex` or `antigravity`), `limit`, `bytes` and `files`. Each entry in `files` has `path` and `bytes`. Guidance exceeds its budget when `bytes` is greater than `limit`.
- Each entry in `items` has `kind` (`rule` or `pack`), `name`, `version` and `bytes`. For an authored rule, `name` is its source path and `version` is `null`. A pack also has `overheadBytes` and `sections`. Each section has `heading`, `bytes` and `enabled`. Atlas always sets `enabled` to `true`. Add the section sizes and pack overhead to get the pack size.
