Reconcile generated guidance, locks and installed skills against saved selections. Project sync includes the root and all configured subdirectories. Personal sync uses the profile's `hosts` or detects hosts when the field is absent. Sync preserves pack versions. When a skill fails its checks or cannot load, sync still writes the guidance and leaves every skill as it was. Sync then prints the skill error and exits with 1. If a guidance file leads into a recorded skill copy, sync still stops before writing anything.

- `--scope project|user` selects the current project by default or the personal profile.
- `--home <dir>` overrides the home. It requires `--scope user`.
- `--offline` uses verified cached GitHub resources. The cache must already contain the content. By default Atlas can fetch missing GitHub content.
- `--dry-run` previews guidance and skill changes without applying them. It can run with `--offline`. Read the output for planned writes even when the command succeeds.

```sh
atlas sync --offline --dry-run
```

Atlas exits with 0 for successful sync or preview, 1 for invalid state or failed reconciliation, and 2 for rejected command syntax or flags. A project with GitHub sources needs a warm cache for this example.
