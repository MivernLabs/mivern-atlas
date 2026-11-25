# Mivern Atlas

Atlas manages versioned agent guidance. Select packs for a project, commit the pins and generated guidance, and keep local instructions in the project's own `AGENTS.md`.

## Build and try it

Build with Bun 1.4.5, the version pinned in `package.json`.

```sh
bun install --frozen-lockfile
bun run build
```

The build produces `dist/atlas`, a standalone executable for the build platform. Run it from the root of the project you want to configure. The executable can be named `atlas` or `mivern-atlas`.

```sh
atlas init
atlas add react
atlas sync
atlas update
atlas doctor
```

| Command | Behavior |
|---|---|
| `init` | Selects `core` in a new project and creates the root router if it is missing. If an authored `AGENTS.md` exists, add a Markdown link to `.atlas/AGENTS.md` yourself. |
| `add <pack>` | Selects a bundled pack and regenerates guidance. Adding an already selected pack keeps its pin. |
| `sync` | Recreates generated guidance from exact pins. |
| `update` | Advances known pins to the latest versions bundled in this executable and reports changed versions. Install a newer Atlas build to get newer catalog versions. |
| `doctor [--json]` | Checks pins, generated output and the Markdown link from the root instructions. Returns a failing status when a check fails. |

Root `atlas.json` stores selected versions and `.atlas/AGENTS.md` holds the generated guidance. Atlas detects edits to generated output and stops before replacing it. Save project-specific edits in your authored root instructions before regenerating. The starter catalog bundles `core` and `react`; all commands run offline. See the [guidance authoring guide](docs/guidance.md) for policy boundaries and planned extensions.

Projects initialized with the first build can still use `.atlas/atlas.json`. To migrate, move it to root `atlas.json` and run `atlas sync`. Atlas stops if both files exist so you can reconcile their pins.

## Develop

```sh
bun run check
bun test
bun run build
```

Run the CLI from source with `bun run atlas --help`.

Use `atlas <command> --help` for command usage. Exit status `0` means success, `1` means an operation or diagnostic failed, and `2` means invalid arguments. The JSON diagnostic array uses stdout even when a project check fails. Argument and operational errors use stderr.
