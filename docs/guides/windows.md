---
title: Use Atlas on Windows
description: Choose a Windows build and write portable paths for sources and project scopes.
---

Use the npm launcher with Node.js 22 or later, or download the Windows executable for your CPU. Follow [installation](https://docs.mivern.ai/atlas/getting-started/install) to verify the binary and put `atlas.exe` on your PATH.

Atlas stores your personal profile in `%USERPROFILE%\.atlas`. In PowerShell, address it as `$env:USERPROFILE\.atlas`. Try a separate home and the Codex user target with these PowerShell commands:

```powershell
New-Item -ItemType Directory -Force -Path './atlas-test-home/.codex' | Out-Null
atlas init --scope user --home './atlas-test-home'
atlas doctor --scope user --home './atlas-test-home'
```

To set up a sample project and nested scope in PowerShell, run:

```powershell
New-Item -ItemType Directory -Force -Path './atlas-sample/apps/web' | Out-Null
Set-Location './atlas-sample'
atlas init
atlas add react --path 'apps/web'
atlas scope list
atlas doctor
```

Use forward slashes in `atlas.json` and pack descriptors. Atlas converts CLI scope paths and `--path` values from backslashes to forward slashes. Quote paths that contain spaces. See the [monorepo guide](https://docs.mivern.ai/atlas/guides/monorepo) for the rules common to all platforms.

On Windows, each scope path component must avoid `: < > | ? * "` and must end in neither a period nor a space. Use an existing project-relative directory. Drive-qualified paths and UNC paths fail the project-relative validation.
