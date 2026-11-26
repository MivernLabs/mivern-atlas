# Mivern Atlas

Atlas manages versioned agent guidance. Select packs for a project, commit the pins and generated guidance, and keep local instructions in the project's own `AGENTS.md`.

See the [package manager roadmap](docs/roadmap.md) for declarative pack sources, user and project skill installation, distribution, and agent tooling.
The [design handbook](docs/design/README.md) carries the reviewed decisions and examples from Mivern Playbook.

## Build and try it

Build with Bun 1.4.5, the version pinned in `package.json`.

```sh
bun install --frozen-lockfile
bun run build
```

The build produces `dist/atlas`, a standalone executable for the build platform. Run it from the root of the project you want to configure. The executable can be named `atlas` or `mivern-atlas`.

```sh
atlas init
atlas add react@1.0.0
atlas sync
atlas update
atlas doctor
```

| Command | Behavior |
|---|---|
| `init` | Selects `core` in a new project and creates the root router if missing. It also creates `CLAUDE.md` with `@AGENTS.md` when neither project location already has Claude instructions. |
| `add <pack>` | Selects a bundled or sourced pack, optionally with `@version`, or reads a local versioned JSON descriptor. Omitting the version for a selected pack keeps its pin. |
| `source add <alias> <path-or-repo>` | Registers a local path or GitHub source. For GitHub, supply `--ref` and optionally `--path`. |
| `sync [--scope project\|user] [--dry-run] [--offline]` | Restores project guidance and selected skills by default. User scope restores personal skills. Offline mode requires verified cached GitHub content. |
| `update` | Advances known pins to the latest versions in their configured sources and reports changed versions. Bundled packs get newer versions through a newer Atlas build. |
| `doctor [--json]` | Checks pins, generated output and the Markdown link from the root instructions. Returns a failing status when a check fails. |

Commit root `atlas.json`, `atlas.lock.json`, and `.atlas/AGENTS.md` together. The manifest records selections and sources. The lock records exact pack versions, rendered instruction digests and GitHub source commits. Atlas detects edits to generated output and stops before replacing it. The bundled catalog covers shared engineering, agent workflow, languages, frameworks and layouts. See the [catalog](docs/design/catalog.md). Bundled and local-directory operations work offline. See the [guidance authoring guide](docs/guidance.md).

Projects initialized with the first build can still use `.atlas/atlas.json`. To migrate, move it to root `atlas.json` and run `atlas sync`. Atlas stops if both files exist so you can reconcile their pins.

Rerun `atlas init` to add a missing Claude bridge to an existing project. If you already maintain `AGENTS.md`, add a Markdown link to `.atlas/AGENTS.md`. If you already maintain `CLAUDE.md`, you can add the `@AGENTS.md` import alongside your Claude-specific guidance. [Claude Code import guidance](https://code.claude.com/docs/en/memory#share-one-file-with-other-coding-tools)

## Use a GitHub pack

```sh
atlas source add team https://github.com/example/handbook --ref <commit-sha> --path packs
atlas add team/review@1.0.0
atlas sync --offline
```

The source may also start from a tag or branch. Atlas resolves that ref once and records the exact commit. The example reads `packs/review/1.0.0.json` and its instruction resources from that commit. Use `GH_TOKEN` or `GITHUB_TOKEN` with read access for private repositories. Atlas stores fetched guidance in a Git-ignored project cache. A cold cache requires an online sync. `update` can select newer pack files at the configured commit. Change the commit in `atlas.json` deliberately when adopting a newer source snapshot.

## Use a local pack

Create a versioned Markdown file such as `../handbook/packs/review/1.0.0.md`, or a `1.0.0.json` descriptor with resources relative to the pack directory. Add the source to `atlas.json` alongside your existing pins or run `atlas source add team ../handbook/packs`. To select a descriptor directly, use `atlas add ../handbook/packs/review/1.0.0.json`.

```json
{
  "schema": 1,
  "sources": { "team": "../handbook/packs" },
  "packs": { "core": "1.0.0" }
}
```

Run `atlas add team/review`. Atlas adds the selected version and its content checksum to the manifest. Keep the source checkout available at the configured relative path. Pack directories and version files may be symlinks to real directories and files. Atlas checks the content at the resolved target against the pin. To change a pack, add a new version file and keep the old one available for existing pins. Run `atlas update` in each project when you want it to advance.

## Install skills

```sh
atlas skill add react@1.0.0 --scope project --host codex --host claude
atlas skill add ./skills/review --scope user --host codex --dry-run
atlas skill add https://github.com/example/handbook --ref <commit-sha> --path skills/review --scope user --host claude
```

Use a bundled or configured pack name, a local skill directory, or a GitHub repository pinned by `--ref`. Use `--name` when a pack contains multiple skills. Atlas installs the complete folder under `.agents/skills/` for Codex or `.claude/skills/` for Claude. Project scope starts at the project root. User scope starts at your home directory, or at a directory supplied with `--home`. Open a fresh host session to check that it discovers the installed skill.

Repeat the command to update a copy managed by Atlas. Atlas preserves an unmanaged or locally edited copy and reports the conflict. Pack versions and GitHub revisions must stay immutable. Installing a skill leaves project pack pins alone. Installations copy resources, including assets and scripts, without running them. Local executable bits are preserved. GitHub Contents downloads are installed as regular files without executable bits.

Commit project `atlas.skills.json` and `atlas.skills.lock.json` to select the same skills in a fresh checkout. `atlas sync --dry-run` previews changes, and `atlas sync` restores project guidance and skills. Personal selections live in `~/.atlas/` and are restored independently with `atlas sync --scope user`. Use `--offline` to use verified cached GitHub bundles, or sync online to fill a cold cache.

## Develop

```sh
bun run check
bun test
bun run smoke
```

Run the CLI from source with `bun run atlas --help`.

Use `atlas <command> --help` for command usage. Exit status `0` means success, `1` means an operation or diagnostic failed, and `2` means invalid arguments. The JSON diagnostic array uses stdout even when a project check fails. Argument and operational errors use stderr.
