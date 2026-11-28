# Mivern Atlas

Atlas manages versioned agent guidance and skills for projects and personal profiles. Select packs, author local rules in `.atlas/rules/`, and sync the managed section of `AGENTS.md` or your hosts' global instruction files.

See the [package manager roadmap](contributing/roadmap.md) for declarative pack sources, user and project skill installation, distribution, and agent tooling.
The [design handbook](contributing/design/README.md) carries the reviewed decisions and examples from Mivern Playbook.

## Install Atlas

The npm launcher requires Node.js 22 or newer. The packages are private to the MivernLabs organization. Add these lines to your user-level `~/.npmrc` and set `NODE_AUTH_TOKEN` to a token with `read:packages` and access to the packages. npm ignores project-level `.npmrc` files during global installs.

```ini
@mivernlabs:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

```sh
npm install -g @mivernlabs/atlas
atlas --version
```

You can also download a standalone binary for your OS and architecture. Choose the musl build on Alpine Linux. Compare the download's SHA-256 digest with the matching entry in `SHA256SUMS` before running it. [GitHub Releases](https://github.com/MivernLabs/mivern-atlas/releases)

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
| `init` | Selects `core` for a new profile, creates `.atlas/rules/project.md` when the rules directory is missing, and renders guidance. For projects, creates a Claude bridge when neither Claude instruction file exists. |
| `add <pack> [--path <scope>]` | Selects a bundled or sourced pack, optionally with `@version`, or reads a local versioned JSON descriptor. Omitting the version for a selected pack keeps its pin. Use `--path` to select it for an existing project directory. |
| `remove <pack> [--path <scope>] [--scope user]` | Removes a pack selection and its lock entry, then syncs. Retires its cached content when no selection needs it. |
| `scope list` | Lists each project scope, its selected packs, and its authored rule files. |
| `scope remove <scope>` | Removes a project scope, its lock entries, and its managed guidance. Reports preserved authored content. |
| `source add <alias> <path-or-repo>` | Registers a source for the project, or for your personal profile with `--scope user`. For GitHub, supply `--ref` and optionally `--path`. |
| `sync [--dry-run] [--offline]` | Restores root and scoped guidance and selected skills. Offline mode uses verified cached GitHub content. |
| `update` | Advances root and scoped pins to the latest versions in their configured sources and reports changed versions. Bundled packs get newer versions through a newer Atlas build. |
| `doctor [--json]` | Checks pins, guidance drift, Claude bridges, guidance size budgets, overlapping pack selections, and skill duplicates. Warnings keep exit status 0. |
| `hosts [--scope project\|user] [--json] [--home <dir>]` | Lists all hosts, their detection status, instruction paths, and chosen skill directories, with notes and documentation. |

Commit root `atlas.json`, `atlas.lock.json`, `AGENTS.md`, the Claude bridge, and authored files under `.atlas/rules/`. Atlas renders rules in filename order, then packs in manifest order. It checks the managed section's checksum before replacing it and preserves the surrounding text. See the [catalog](contributing/design/catalog.md) and [guidance authoring guide](contributing/pack-maintenance.md).

Projects with a legacy `.atlas/atlas.json` can move it to root `atlas.json` and run `atlas sync`. Sync migrates a verified `.atlas/AGENTS.md` into the root file. Delete the old Markdown link from your authored guidance. For an existing Claude file, add `@AGENTS.md` in root `CLAUDE.md` or `@../AGENTS.md` in `.claude/CLAUDE.md`. [Claude Code import guidance](https://code.claude.com/docs/en/memory#share-one-file-with-other-coding-tools)

## Per-path project guidance

Use the root for shared rules and select stack-specific packs for the directories where they apply.

```sh
atlas add rails --path control-plane
atlas add react --path apps/web
atlas scope list
atlas sync
atlas doctor
```

The project manifest records each scope under `scopes`. Scope paths must name existing directories, use normalized paths relative to the project root, and have no leading or trailing slash, `.` or `..` components, or symlinks. Atlas reserves `.atlas`, `.agents`, `.claude`, `.git`, and `node_modules` anywhere in a scope path. Each scope uses the same pack pin format as the root and locks packs independently.

```json
{
  "schema": 2,
  "packs": { "core": "1.0.0" },
  "scopes": {
    "control-plane": { "packs": { "rails": "1.0.0" } },
    "apps/web": { "packs": { "react": "1.0.0" } }
  }
}
```

Keep root rules flat under `.atlas/rules/`. Put scoped rules in `.atlas/scopes/<scope>/*.md`, such as `.atlas/scopes/apps/web/review.md`. Atlas renders each directory's authored rules in filename order before its packs. Authored rules take precedence where they contradict a pack rule. The root `AGENTS.md` indexes the scoped `AGENTS.md` files so sessions started outside a scope can find them. Atlas creates a scoped `CLAUDE.md` importing `@AGENTS.md` when neither supported Claude file exists. Commit the scoped rule files, `AGENTS.md`, and Claude bridge with the project manifest and lock.

Doctor checks the scoped directories, sections, and Claude imports. It warns above 24,000 and 32,768 bytes per `AGENTS.md` and above 32,768 bytes for the root-to-scope chain. It also warns when a root or ancestor scope already selects a pack selected in a descendant scope. Missing scope directories fail doctor.

Run `atlas scope remove apps/web` to remove the selection and managed section. Atlas requires a local creation record to delete a file containing only its managed section or generated Claude bridge. A clone without those records keeps the generated files. Atlas preserves authored content and leaves files under `.atlas/scopes/` in place.

## Personal guidance

```sh
atlas hosts --scope user
atlas init --scope user
atlas add react@1.0.0 --scope user
atlas sync --scope user --dry-run
atlas doctor --scope user
```

`init`, `add`, `remove`, `sync`, `update`, and `doctor` accept `--scope user` and optional `--home <dir>`. A new personal profile starts with no packs. The personal manifest, lock, rules and cache live under `~/.atlas/` or the supplied home. Add a `"hosts": ["codex", "claude"]` field to `~/.atlas/atlas.json` to pin the targets. With the field omitted, Atlas detects targets from executable names on PATH and host directories in the selected home each time it renders guidance. Use `atlas hosts --scope user --json` to inspect detection and the default skill covering set. See the [host matrix](contributing/design/hosts.md) for global instruction paths, Gemini CLI setup, and host limitations.

### Clone a personal profile

Keep a profile repository at `~/.atlas`. On a new machine, clone it there and run an online sync to populate the GitHub caches.

```sh
git clone <profile-repo> ~/.atlas
atlas sync --scope user
atlas doctor --scope user
```

Commit `.gitignore`, `atlas.json`, `atlas.lock.json`, `atlas.skills.json`, `atlas.skills.lock.json`, `rules/`, and any local catalog or skill directories the profile uses. Atlas adds ignore entries for its caches, write locks, temporary files, skill install receipts, and recovery records. Host guidance and installed skills live outside the profile repository.

Keep local sources under `~/.atlas` for a self-contained clone. For example, `atlas source add mine "$HOME/.atlas/packs" --scope user` stores `.atlas/packs`, relative to the home directory. Existing relative sources outside the profile still require the same relative layout. Atlas detects hosts again after cloning unless the profile manifest pins them. Sync reports old install routes for absent hosts and leaves those copies alone.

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
  "schema": 2,
  "sources": { "team": "../handbook/packs" },
  "packs": { "core": "1.0.0" }
}
```

Atlas writes `atlas.json` as schema 2 and still reads schema 1 files as earlier versions did. The next command that writes a schema 1 file upgrades it. If a personal schema 1 source names one folder for guidance and another for skills, the upgrade writes it as `{ "guidance": "<route>", "skills": "<route>" }`, so both keep reading the folder they read before. `atlas source add` with the same name gives its guidance a new folder. While any skill still uses the source, skills keep reading their folder; otherwise the source becomes one folder for both. In schema 2, a source path that starts with `..` is read from the resolved path of the project or home, so a link in front of that folder does not change which catalog it names.

Run `atlas add team/review`. Atlas adds the selected version and its content checksum to the manifest. Keep the source checkout available at the configured relative path. Pack directories and version files may be symlinks to real directories and files. Atlas checks the content at the resolved target against the pin. To change a pack, add a new version file and keep the old one available for existing pins. Run `atlas update` in each project when you want it to advance.

## Install skills

```sh
atlas skill add react@1.0.0
atlas skill add ./skills/review --scope user --host codex --dry-run
atlas skill add https://github.com/example/handbook --ref <commit-sha> --path skills/review --scope user --host claude
```

Use a bundled or configured pack name, a local skill directory, or a GitHub repository pinned by `--ref`. Use `--name` when a pack contains multiple skills. Atlas installs the complete folder into the fewest directories that cover the requested hosts. Project scope defaults to all hosts and uses `.agents/skills/`, `.claude/skills/`, and `.kiro/skills/`. User scope defaults to detected hosts in the selected home. Repeat `--host <id>` to select specific hosts, or use `--host all` to select every host. Open a fresh host session to check that it discovers the installed skill.

Repeat the command to update a copy managed by Atlas. Atlas adopts an identical unmanaged copy in a selected destination and reports a conflict when an unmanaged copy differs or a managed copy was edited. Recorded adoptions can be updated and are kept when host targets change. Pack versions and GitHub revisions must stay immutable. Installing a skill leaves project pack pins alone. Installations copy up to 512 files and 16 MiB per skill, including assets and scripts, without running them. Local executable bits are preserved. GitHub Contents downloads are installed as regular files without executable bits.

Commit project `atlas.skills.json`, `atlas.skills.lock.json`, and `.atlas/.gitignore` to share the selections and ignore machine-local install records in a fresh checkout. `atlas sync --dry-run` previews changes, and `atlas sync` restores project guidance and skills. Personal selections live in `~/.atlas/` and are restored independently with `atlas sync --scope user`. Use `--offline` to use verified cached GitHub bundles, or sync online to fill a cold cache.

## Develop

```sh
bun run check
bun test
bun run smoke
```

Run the CLI from source with `bun run atlas --help`.

Use `atlas <command> --help` for command usage. Exit status `0` means success, `1` means an operation or diagnostic failed, and `2` means invalid arguments. The JSON diagnostic array uses stdout even when a check fails. Each entry has `ok`, `file`, `message`, and `level` (`ok`, `warn`, or `fail`). Argument and operational errors use stderr.
