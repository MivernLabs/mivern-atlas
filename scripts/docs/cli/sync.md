Reconcile generated guidance, locks and installed skills against saved selections. Project sync includes the root and all configured subdirectories. Personal sync uses the profile's `hosts` or detects hosts when the field is absent. Sync preserves pack versions.

- `--scope project|user` selects the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--offline` uses verified cached GitHub resources. The cache must already contain the content. By default Atlas can fetch missing GitHub content.
- `--dry-run` previews guidance and skill changes without applying them. It can run with `--offline`. Read the output for planned writes even when the command succeeds.

```sh
atlas sync --offline --dry-run
```

Atlas aligns the guidance paths and their `updated` or `unchanged` status on stdout. It prints its operation header, elapsed time and warnings on stderr. Dry runs omit the header and timing.

Atlas exits with 0 for successful sync or preview, 1 for invalid state or failed reconciliation, and 2 for rejected command syntax or flags. A project with GitHub sources needs a warm cache for this example.

When a `disabled` entry matches no section in the pinned version or names a repeated heading without an occurrence, sync ignores the entry. Every matching section stays in the guidance. Sync prints a warning on stderr that names the `disabled` list holding the entry, and exits with 0. When removing a pack's disabled sections would change how its kept sections render, sync renders the whole pack and prints a warning that names the pack.

If Atlas sees edits inside its managed section, move them into authored rules and rerun `atlas sync`. See [recovery](https://docs.mivern.ai/atlas/guides/recovery) for the paths and steps.
