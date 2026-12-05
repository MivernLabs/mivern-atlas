Initialize the current project by default. Atlas selects the latest bundled `core` when it creates the manifest. It creates a rule scaffold, writes the guidance and lock, and adds a Claude bridge if neither supported Claude instruction file exists. Existing selections and authored rules stay in place.

Atlas adds root-anchored `-text` rules to the project or profile `.gitattributes` for shared JSON state and pinned local skill sources inside that scope. In projects it also protects the host skill install folders. Git skips line-ending conversion for these paths. Atlas preserves existing attribute lines. Commit `.gitattributes` with the shared configuration.

- `--scope project|user` selects the current project or personal profile. A new personal profile starts with no packs. Atlas writes to selected or detected user instruction files immediately and may set a missing Codex `project_doc_max_bytes`.
- `--home <dir>` selects a different home for a personal profile. It requires `--scope user`.

To try personal initialization with Codex detected, run:

```sh
mkdir -p ./atlas-test-home/.codex
atlas init --scope user --home ./atlas-test-home
```

The first initialization that creates `atlas.json` prints the Atlas banner on stderr on a Unicode-capable terminal. The letters use the default foreground color. Atlas colors the trailing square when color is on.

Atlas exits with 0 after it writes or confirms the setup, 1 if initialization fails and 2 for rejected command syntax or flags.
