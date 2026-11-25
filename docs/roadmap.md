# Atlas package manager roadmap

Atlas manages instructions, skills and related resources for people and projects. Today the CLI can select bundled or local Markdown packs, pin local content and regenerate project guidance. This roadmap describes the next command and storage contracts. The examples below show proposed syntax.

## 1. Resolve declarative packs and lock their contents

Start here. Replace the built-in per-pack TypeScript entries with a data catalog backed by the same descriptor format that local and GitHub sources use. Ship a small offline Atlas catalog with the binary. Keep Atlas-owned packs in this repository and version them independently of the executable.

```text
packs/
  react/
    1.0.0.json
    1.0.0/
      rules.md
      skills/remote-data-ownership/SKILL.md
```

```json
{
  "schema": 1,
  "name": "react",
  "version": "1.0.0",
  "resources": [
    { "kind": "instructions", "path": "1.0.0/rules.md" },
    { "kind": "skill", "path": "1.0.0/skills/remote-data-ownership" }
  ]
}
```

Accept the Atlas catalog, a local directory or descriptor path, and a GitHub repository with an optional subdirectory and revision. A tag can select a release and a full commit SHA can pin the source directly. GitHub URLs resolve to an exact commit before the source is locked. The source commit and the pack version are separate fields. Retain the existing local Markdown format during migration.

```text
atlas add react@1.0.0
atlas add ./packs/react/1.0.0.json
atlas source add team ../handbook/packs
atlas source add team https://github.com/example/handbook --ref <commit-sha>
atlas add team/react@1.0.0
```

The root `atlas.json` holds the selected sources and requirements. A separate `atlas.lock.json` records resolved versions, exact source revisions and integrity digests. Migrate current exact pins into the lock without advancing them. Cache verified content outside authored files so `sync --offline` can materialize it on a warm cache and fail clearly when an input is missing.

| Operation | Expected behavior |
|---|---|
| `add` | Select a pack and resolve its pin |
| `sync` | Materialize the lock without advancing versions |
| `update` | Resolve newer eligible versions and show the changes before applying |
| `doctor` | Report bad pins, missing content, install conflicts and drift |
| `explain` | Show which resources apply and where each one came from |

Prove this slice with one local catalog, one GitHub source pinned by commit, and two consumers on different versions. Re-sync from the lock with the source ref moved. Verify that a changed published version or a missing offline cache produces an actionable error.

## 2. Install guidance and skills at project or user scope

The CLI now installs a selected skill from a pack, local directory or pinned GitHub source into the requested scope and host locations. It records ownership at each destination and preserves conflicting files. The remaining work in this stage is declarative skill selection and sync, user instruction profiles, and host discovery verification.

Give projects and users separate manifests and locks. A project install changes only that project. A user install changes the selected user's host directories. Project output in CI remains independent of a developer's personal profile. Session explanations can show both. Model routing follows explicit task choice, personal choice, then project default. Project review requirements remain visible even when the user has fewer models available.

Use host adapters for Codex and Claude Code. Their documented default skill locations are below. Offer explicit destination overrides for custom hosts and homes. [Host skill locations](https://developers.openai.com/api/reference/cli)

| Host | Project skills | User skills |
|---|---|---|
| Codex | `.agents/skills/` | `~/.agents/skills/` |
| Claude Code | `.claude/skills/` | `~/.claude/skills/` |

```text
atlas skill add team/remote-data-ownership --scope project --host codex --host claude
atlas skill add ./skills/review --scope user --host codex
atlas sync --scope project --dry-run
```

Atlas installs the complete skill folder and records its source revision and output ownership. A sync can replace a matching managed copy. A user-authored or modified copy needs a conflict report. Install only into the requested scope and host, preserve references and assets, validate archive paths, and never execute a skill's scripts during installation. Verify actual discovery in a fresh session before calling a host adapter supported.

Use the Murmot pagination pilot to test the project adapter and a temporary home to test the user adapter. Exercise both with the same pack lock. Confirm separate local instructions survive and the React skill respects Murmot's query library.

## 3. Release reproducible builds

The first CI workflow runs type checking, tests, the compiled smoke test and Atlas's own `doctor` on Linux and macOS. Use the pinned Bun toolchain and frozen dependency lock. Add Windows when the native binary and installation tests pass there.

- Put tested standalone binaries and SHA-256 checksums on an explicitly tagged GitHub Release. Label assets by platform and architecture. [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)
- Add a scoped npm distribution on GitHub Packages, for example `@mivernlabs/atlas`, for teams installing through a package manager. Set a narrow package allowlist and test the installed `atlas` entrypoint before publishing. GitHub Packages requires registry authentication. The publishing job can use the associated repository's `GITHUB_TOKEN`. [GitHub Packages npm registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry)
- Verify the version, executable behavior and manifest migration from the release artifacts. Keep pack publication and executable publication independently versioned.

## 4. Expose Atlas to agent tooling

Keep one resolver and planner behind human CLI commands, JSON output and a later MCP adapter. Start tool access with read-only explain, inspect and plan operations. Tool-driven writes go through the same scope and ownership checks as the CLI. Keep MCP integrations, hooks and host configuration distinct from Markdown and skill content. Each executable capability needs its own selection and install plan.
