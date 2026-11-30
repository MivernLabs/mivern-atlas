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

Check that Atlas prints `{{version}}`. npm installs the launcher and the matching platform package for your machine from npmjs.com. You do not need a token or any .npmrc setup.

The package installs `atlas` and `mivern-atlas` for the same launcher. Use `mivern-atlas` if another `atlas` command is already on your PATH.

The npm packages include `LICENSE` and `THIRD-PARTY-NOTICES.txt`.

If you installed an earlier Atlas from GitHub Packages, your user-level `~/.npmrc` (on Windows, `%USERPROFILE%\.npmrc`) may still point `@mivernlabs` to `https://npm.pkg.github.com`. npm reads the whole `@mivernlabs` scope from one registry. Remove that line and its `//npm.pkg.github.com/:_authToken` line to switch to npmjs.com. Keep both lines to stay on GitHub Packages. GitHub Packages still receives every release.

## Install a standalone binary

Download the binary and `SHA256SUMS` from the [release for Atlas {{version}}](https://github.com/MivernLabs/mivern-atlas/releases/tag/v{{version}}).

| Platform | Arm64 | x64 |
| --- | --- | --- |
| macOS | `atlas-darwin-arm64` | `atlas-darwin-x64` |
| Linux with glibc | `atlas-linux-arm64` | `atlas-linux-x64` |
| Linux with musl, including Alpine | `atlas-linux-arm64-musl` | `atlas-linux-x64-musl` |
| Windows | `atlas-windows-arm64.exe` | `atlas-windows-x64.exe` |

The release also includes each binary as an archive with `.tar.gz` appended to its name, for example `atlas-darwin-arm64.tar.gz` or `atlas-windows-x64.exe.tar.gz`. Each archive contains the binary, `LICENSE`, and `THIRD-PARTY-NOTICES.txt`. `THIRD-PARTY-NOTICES.txt` holds the licenses of the third-party code that Atlas ships. `RELEASE_ASSET_SHA256SUMS` on the release page lists the SHA-256 of every release asset, including each archive.

On macOS or Linux, verify the downloaded binary against its line in `SHA256SUMS` before you run it. On an Apple Silicon Mac, run this command from the download directory:

```sh
grep '  atlas-darwin-arm64$' SHA256SUMS | shasum -a 256 -c -
```

On Linux, replace `shasum -a 256 -c -` with `sha256sum -c -` and use your binary name in the pattern. Continue only if the check reports `OK`. On Windows, calculate the SHA-256 digest with PowerShell's `Get-FileHash` and compare all 64 hexadecimal characters with the matching entry in `SHA256SUMS`.

On macOS or Linux, mark the verified file executable, name it `atlas`, and place it in a directory on your `PATH`. On Windows, name it `atlas.exe` and place it in a directory on your `PATH`. Run `atlas --version` to check the result.

Release builds sign both macOS binaries with a Developer ID Application certificate. Apple then notarizes them. To check the signature, run `codesign -dv --verbose=2 <file>`. Replace `<file>` with the path to your verified binary. Confirm that the output includes `Authority=Developer ID Application: Frederic Choquette (A5ZT6VG65P)`.

Apple cannot attach a notarization ticket to a single executable file. When you download a binary in a browser, Gatekeeper fetches the ticket online on the first run. You need a network connection for that first run. npm, `curl`, and `tar` do not mark the files they write as quarantined. Gatekeeper does not check an npm install or a command-line download.

On Windows, keep Atlas projects on an NTFS or ReFS drive. Atlas reads each folder's Windows file ID to tell which folders it created, and Windows gives no file ID on an exFAT drive. Atlas commands that write stop there with exit code 1.

## Set up shell completion

`atlas completion <shell>` prints a completion script to stdout for `bash`, `zsh`, `fish`, or `powershell`. Atlas does not edit startup files. You add one line to your shell's startup file, then open a new shell.

For Bash, add this line to `~/.bashrc`:

```sh
eval "$(atlas completion bash)"
```

See the [completion reference](https://docs.mivern.ai/atlas/reference/cli/completion) for `zsh`, `fish`, and `powershell`.

Next, [set up your first project](https://docs.mivern.ai/atlas/getting-started/first-project).
