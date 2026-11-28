List host IDs, detection status, instruction targets, preferred skill destinations and setup links. Detection uses host executables on `PATH` and directories in the selected home. The listing shows detection even when the profile pins a different host list.

- `--scope project|user` defaults to project paths. Pass `--scope user` for personal paths and detected personal skill destinations.
- `--home <dir>` sets the home used for detection. This command accepts it in either scope.
- `--json` writes a host array to stdout. Text output is the default. Ignored home override warnings go to stderr.

```sh
atlas hosts --scope user --json
```

Atlas exits with 0 for a successful listing, including when no hosts are detected, 1 for operation errors and 2 for rejected command syntax or flags.
