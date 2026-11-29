# Mivern Atlas

Mivern Atlas manages versioned coding-agent rules and skills for projects and personal profiles. Choose packs, add your own rules and use Atlas to render instructions or install skills for supported hosts.

## Install

The repository, its releases and its npm packages are private to MivernLabs. With access, download a standalone binary and verify it against `SHA256SUMS` on the [release page](https://github.com/MivernLabs/mivern-atlas/releases/latest), or install `@mivernlabs/atlas` with npm and Node.js 22 or later. Use `mivern-atlas` if another CLI already uses `atlas` on your PATH. See [installation](docs/getting-started/install.md) for the registry setup and verification steps.

## Set up a project

Run these commands from the project root.

```sh
atlas init
atlas add typescript@1.1.0
atlas doctor
```

Atlas renders rules into `AGENTS.md` and creates a Claude import file if one is missing. Edit project rules under `.atlas/rules/` and run `atlas sync`. Use `atlas init --scope user` for rules that follow you across projects.

See the [documentation](docs/index.md) for first-run tutorials, the [pack catalog](docs/packs/index.md) and the [CLI reference](docs/reference/cli/index.md). See [CONTRIBUTING.md](CONTRIBUTING.md) for development and bundled pack changes.
