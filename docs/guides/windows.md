---
title: Use Atlas on Windows
description: Choose a Windows build and write portable paths for sources and project scopes.
---

Use the npm launcher with Node.js 22 or later, or download the Windows executable for your CPU. Follow [installation](https://docs.mivern.ai/getting-started/install) to verify the binary and put `atlas.exe` on your `PATH`.

Use forward slashes in `atlas.json` and pack descriptors. Atlas normalizes backslashes in CLI scope paths and the `--path` option. Quote paths that contain spaces. Project scope paths must name existing directories and stay relative to the project root. Host discovery checks `PATH` and directories under the selected user home.

Use PowerShell or another shell to run commands that invoke `atlas`. For setup snippets that use POSIX shell tools, create the same directories and files in PowerShell or use Git Bash.
