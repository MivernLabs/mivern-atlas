---
title: Install Atlas
description: Install Atlas {{version}} from GitHub Packages or run a verified release binary.
---

Choose the npm launcher if you already use Node.js 22 or newer. Choose a standalone binary to run Atlas without Node.js or Bun. The repository, its releases and its npm packages are private to MivernLabs. Both installation methods require access.

## Install with npm

The `@mivernlabs/atlas` package and its platform packages are private to MivernLabs. Use a GitHub personal access token (classic) with `read:packages` and an account that can read the packages. Set `NODE_AUTH_TOKEN` to the token in your shell. Keep the token out of your repository and shell history.

Add these lines to your user-level `~/.npmrc` (on Windows, `%USERPROFILE%\.npmrc`). npm global installs ignore a project's `.npmrc`.

```ini
@mivernlabs:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

```sh
npm install -g @mivernlabs/atlas@{{version}}
atlas --version
```

Check that Atlas prints `{{version}}`. If npm returns an authentication or package access error, check the token scope, package permissions and the registry in your user-level file.

## Install a standalone binary

Download the binary and `SHA256SUMS` from the [release for Atlas {{version}}](https://github.com/MivernLabs/mivern-atlas/releases/tag/v{{version}}).

| Platform | Arm64 | x64 |
| --- | --- | --- |
| macOS | `atlas-darwin-arm64` | `atlas-darwin-x64` |
| Linux with glibc | `atlas-linux-arm64` | `atlas-linux-x64` |
| Linux with musl, including Alpine | `atlas-linux-arm64-musl` | `atlas-linux-x64-musl` |
| Windows | `atlas-windows-arm64.exe` | `atlas-windows-x64.exe` |

On macOS or Linux, check the matching line from `SHA256SUMS` before running the download. For example, on an Apple Silicon Mac, run this from the download directory.

```sh
grep '  atlas-darwin-arm64$' SHA256SUMS | shasum -a 256 -c -
```

On Linux, use `sha256sum -c -` in place of `shasum -a 256 -c -` and use your binary name in the pattern. Continue only if the check reports `OK`. On Windows, calculate the SHA-256 digest with PowerShell's `Get-FileHash` and compare all 64 hexadecimal characters with the matching entry in `SHA256SUMS`.

On macOS or Linux, mark the verified file executable, name it `atlas`, then place it in a directory on your `PATH`. On Windows, name it `atlas.exe` and place it in a directory on your `PATH`. Run `atlas --version` to check the result.

The macOS binaries lack a Developer ID signature and notarization. On macOS, Gatekeeper may block a binary downloaded in a browser. Use the npm launcher if you can. If you verified the binary checksum and want to run the standalone download, remove its quarantine attribute before running it. Replace `<file>` with the verified binary's path.

```text
xattr -d com.apple.quarantine <file>
```

The npm launcher installs both `atlas` and `mivern-atlas`. Use `mivern-atlas` if another `atlas` command is already on your PATH.

On Windows, keep Atlas projects on an NTFS or ReFS drive. Atlas reads each folder's Windows file ID to tell which folders it created, and Windows gives no file ID on an exFAT drive. Atlas commands that write stop there with exit code 1.

Next, [set up your first project](https://docs.mivern.ai/atlas/getting-started/first-project).
