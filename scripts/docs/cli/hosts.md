List host IDs, detection status, selection, instruction targets, skill destinations and setup links. Detection uses host executables on `PATH` and directories in the selected home. In user scope, the profile's `hosts` array selects hosts when it is set, and detection selects them otherwise. The listing shows the skill destination Atlas installs to for each selected host.

- `--scope project|user` defaults to project paths. Pass `--scope user` for personal paths and the skill destinations of the selected personal hosts.
- `--home <dir>` sets the home used for detection. This command accepts it in either scope.
- `--json` writes a host array to stdout. Text output is the default. Ignored home override warnings go to stderr.

```sh
atlas hosts --scope user --json
```

An invalid personal manifest stops the listing with exit code 1, as it stops sync. Atlas exits with 0 for a successful listing, including when no hosts are detected, 1 for operation errors and 2 for rejected command syntax or flags.
