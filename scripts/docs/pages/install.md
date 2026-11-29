---
title: Install Atlas
description: Install Atlas {{version}} from npm or run a verified release binary.
---

Choose the npm launcher if you already use Node.js 22 or newer. Choose a standalone binary to run Atlas without Node.js or Bun.

## Install with npm

```sh
npm install -g @mivernlabs/atlas@{{version}}
atlas --version
```

Check that Atlas prints `{{version}}`. npm installs the launcher and the binary package for your platform from npmjs.com. No token is needed.

If you installed an earlier Atlas from GitHub Packages, your user-level `~/.npmrc` (on Windows, `%USERPROFILE%\.npmrc`) may still map `@mivernlabs` to `https://npm.pkg.github.com`. Remove that line and its `//npm.pkg.github.com/:_authToken` line to install from npmjs.com. Keep both lines to stay on GitHub Packages, which receives the same releases.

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

The macOS binaries carry an ad hoc signature but no Developer ID signature or notarization. npm, `curl` and `tar` do not mark the files they write as quarantined, so Gatekeeper does not check an npm install or a command-line download. Gatekeeper may block a binary downloaded in a browser. If you verified the binary checksum and want to run that download, remove its quarantine attribute before running it. Replace `<file>` with the verified binary's path.

```text
xattr -d com.apple.quarantine <file>
```

The npm launcher installs both `atlas` and `mivern-atlas`. Use `mivern-atlas` if another `atlas` command is already on your PATH.

Next, [set up your first project](https://docs.mivern.ai/atlas/getting-started/first-project).
