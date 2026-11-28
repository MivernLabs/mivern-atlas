---
title: Install Atlas
description: Install Atlas 0.2.0 from GitHub Packages or run a verified release binary.
---

Choose the npm launcher if you already use Node.js 22 or newer. Choose a standalone binary to run Atlas without Node.js or Bun. Both distributions require access to the MivernLabs release or packages.

## Install with npm

The `@mivernlabs/atlas` package and its platform packages are private to MivernLabs. Use a GitHub personal access token (classic) with `read:packages` and an account that can read the packages. Set `NODE_AUTH_TOKEN` to the token in your shell. Keep the token out of your repository and shell history.

Add these lines to your user-level `~/.npmrc` (on Windows, `%USERPROFILE%\.npmrc`). npm global installs ignore a project's `.npmrc`.

```ini
@mivernlabs:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

```sh
npm install -g @mivernlabs/atlas@0.2.0
atlas --version
```

Atlas prints `0.2.0`. If npm returns an authentication or package access error, check the token scope, package permissions and the registry in your user-level file.

## Install a standalone binary

Download the binary and `SHA256SUMS` from the [0.2.0 release](https://github.com/MivernLabs/mivern-atlas/releases/tag/v0.2.0).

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

Next, [set up your first project](https://docs.mivern.ai/getting-started/first-project).
