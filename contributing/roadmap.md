# Atlas package manager roadmap

Atlas manages instructions, skills and related resources for people and projects. Today the CLI can select bundled or local Markdown packs, pin local content and regenerate project guidance. This roadmap describes the next command and storage contracts. The examples below show proposed syntax.

## 1. Resolve declarative packs and lock their contents

Implemented. Replace the built-in per-pack TypeScript entries with a data catalog backed by the same descriptor format that local and GitHub sources use. Ship a small offline Atlas catalog with the binary. Keep Atlas-owned packs in this repository and version them independently of the executable.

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
| `explain` | Show applicable guidance, pack and skill sources, and host byte limits from local state |

Prove this slice with one local catalog, one GitHub source pinned by commit, and two consumers on different versions. Re-sync from the lock with the source ref moved. Verify that a changed published version or a missing offline cache produces an actionable error.

## 2. Install guidance and skills at project or user scope

Implemented. Projects and users have separate guidance manifests, pack locks, and skill selections. Atlas renders a managed section into root `AGENTS.md` for projects and each targeted host's global instruction file for personal profiles. The host registry records instruction paths, detection signals, skill directories, and compatibility notes. Project skills default to all hosts. Personal skills default to detected hosts. See the [host matrix](design/hosts.md).

Skill installs copy the complete folder, record source and output ownership, adopt identical unmanaged copies, and report conflicts for edited or differing files. The CLI preserves references and assets, validates resource paths, and does not execute skill scripts during installation.

Fresh-session verification remains open for each host. Test project and user profile discovery independently, including instruction precedence, duplicate handling, and the React skill's behavior in the Murmot pagination pilot.

## 3. Release reproducible builds

Implemented. The CI workflow runs type checking, tests, the compiled smoke test and Atlas's own `doctor` on Linux, macOS and Windows using the pinned Bun toolchain and frozen dependency lock.

- Put tested standalone binaries and SHA-256 checksums on an explicitly tagged GitHub Release. Label assets by platform and architecture. [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)
- Publish the scoped npm packages, `@mivernlabs/atlas` and one package per platform, to npmjs.com and GitHub Packages from the same verified tarballs. Test the installed `atlas` entrypoint before publishing. The npmjs job publishes through trusted publishing with OIDC and stores no npm token. The GitHub Packages job uses the repository's `GITHUB_TOKEN`. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), [GitHub Packages npm registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry)
- Verify the version, executable behavior and manifest migration from the release artifacts. Keep pack publication and executable publication independently versioned.

## 4. Expose Atlas to agent tooling

Partly implemented in 0.5. `atlas mcp serve` serves three read-only tools over stdio (`explain`, `rules` and `doctor`) and `propose_rule`, which stages a new or revised authored rule in `.atlas/proposals/`. No MCP tool approves a proposal directly. The approval step is not a security barrier. An agent with shell or file access can edit authored rules or run `atlas rules approve`, and host automation can answer elicitation prompts. When the owner approves in the host's MCP form, Atlas writes the rule and asks for a later `atlas sync`. When the owner runs `atlas rules approve`, Atlas writes the rule and syncs guidance automatically. `atlas mcp add`, `remove` and `list` manage stdio MCP server selections in `atlas.json` for Amp, Antigravity, Claude Code, Cursor, Devin Desktop, Factory Droid, Gemini CLI, Junie, Kiro, Muse Code, OpenCode and Zed in project and user scope, and for Cline, Codex, Copilot CLI and Goose in user scope only. Atlas records installed entries in `.atlas/mcp-installs.json` and removes an entry only when its local record and hash still match.

Keep one resolver and planner behind human CLI commands, JSON output and the MCP adapter. Keep expanding read-only tool access to include plan operations. Tool-driven writes go through the same scope and ownership checks as the CLI. Keep MCP integrations, hooks and host configuration distinct from Markdown and skill content. Each executable capability needs its own selection and install plan.
