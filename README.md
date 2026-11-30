# Mivern Atlas

Mivern Atlas manages versioned coding-agent rules and skills for projects and personal profiles. Choose packs, add your own rules and use Atlas to render instructions or install skills for supported hosts.

## Install

Install Atlas from npmjs.com with Node.js 22 or newer. You do not need a token.

```sh
npm install -g @mivernlabs/atlas
```

The package installs `atlas` and `mivern-atlas` for the same launcher. Use `mivern-atlas` if another CLI already uses `atlas` on your PATH.

`atlas completion <shell>` prints a [shell completion](docs/reference/cli/completion.md) script for `bash`, `zsh`, `fish` or `powershell`.

To run Atlas without Node.js, download a standalone binary from the [release page](https://github.com/MivernLabs/mivern-atlas/releases/latest) and verify it against `SHA256SUMS`. See [installation](docs/getting-started/install.md) for verification steps and switching from GitHub Packages.

On Windows, keep Atlas projects on an NTFS or ReFS drive. Atlas reads each folder's Windows file ID to tell which folders it created, and Windows gives no file ID on an exFAT drive. Atlas commands that write stop there with exit code 1.

## Set up a project

`atlas packs` lists the catalog with the latest version and a one-line description of each pack. It changes no files and works before `atlas init`. Run these commands from the project root.

```sh
atlas packs
atlas init
atlas add typescript@1.1.0
atlas doctor
```

Atlas renders rules into `AGENTS.md` and creates a Claude import file if one is missing. Edit project rules under `.atlas/rules/` and run `atlas sync`. Use `atlas init --scope user` for rules that follow you across projects.

See the [documentation](docs/index.md) for first-run tutorials, the [pack catalog](docs/packs/index.md) and the [CLI reference](docs/reference/cli/index.md). See [CONTRIBUTING.md](CONTRIBUTING.md) for development and bundled pack changes.
