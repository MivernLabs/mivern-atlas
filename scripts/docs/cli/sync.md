Reconcile generated guidance, locks and installed skills against saved selections. Project sync includes the root and all configured subdirectories. Personal sync uses the profile's `hosts` or detects hosts when the field is absent. Sync preserves pack versions.

- `--scope project|user` selects the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--offline` uses verified cached GitHub resources. The cache must already contain the content. By default Atlas can fetch missing GitHub content.
- `--dry-run` previews guidance and skill changes without applying them. It can run with `--offline`. Read the output for planned writes even when the command succeeds.

```sh
atlas sync --offline --dry-run
```

Atlas aligns the guidance paths and their `updated` or `unchanged` status on stdout. It prints its operation header, elapsed time and warnings on stderr. Dry runs omit the header and timing. When a skill fails, sync prints the failure on stderr in place of the elapsed time.

Atlas exits with 0 for successful sync or preview, 1 for invalid state or failed reconciliation, and 2 for rejected command syntax or flags. A project with GitHub sources needs a warm cache for this example.

When a skill cannot load or cannot plan its install, sync still writes the guidance and changes no skill. It prints `Skill "<name>" did not sync.` with the reason on stderr for each skill that failed to load, or for the first skill whose plan failed, and exits with 1. A dry run prints the same lines, writes nothing and exits with 1. Fix the skill and run `atlas sync` again. Guidance that sync already wrote then shows as up to date. These failures still stop sync before it writes anything: an unreadable skill state, skill selections that changed during sync, an interrupted skill record that recovery refuses, a recorded skill path that Atlas cannot resolve, a guidance path that leads into a recorded skill path, and a skill path planned before the failure that collides with guidance. When a skill step fails after Atlas wrote the guidance, sync says so and exits with 1, and the next `atlas sync` finishes the skill work.

When a `disabled` entry matches no section in the pinned version or names a repeated heading without an occurrence, sync ignores the entry. Every matching section stays in the guidance. Sync prints a warning on stderr with an `atlas rules enable` command to clear the entry, and exits with 0. If removal would change how the kept sections render or an unclosed Markdown block prevents Atlas from checking them, sync renders the whole pack and prints a warning that names the pack.

If Atlas sees edits inside its managed section, move them into authored rules and rerun `atlas sync`. See [recovery](https://docs.mivern.ai/atlas/guides/recovery) for the paths and steps.
