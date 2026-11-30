---
title: Set up shell completion
description: Complete Atlas commands, options and pack names with Tab.
---

Make sure `atlas` is on your PATH. Add the line for your shell to its startup file. Open a new shell to load it.

## Bash

Add this line to `~/.bashrc`. If you use a login shell, make sure `~/.bash_profile` loads `~/.bashrc`.

```bash
eval "$(atlas completion bash)"
```

## Zsh

Add this line to `~/.zshrc`.

```zsh
autoload -Uz compinit && compinit && source <(atlas completion zsh)
```

If `~/.zshrc` already runs `compinit`, add only `source <(atlas completion zsh)` after it.

## Fish

Add this line to `~/.config/fish/config.fish`. If you set `XDG_CONFIG_HOME`, use `$XDG_CONFIG_HOME/fish/config.fish`.

```fish
atlas completion fish | source
```

## PowerShell

Add this line to `$PROFILE`. Create the file if it does not exist.

```powershell
atlas completion powershell | Out-String | Invoke-Expression
```

## Try it

Type `atlas ` with a trailing space and press Tab to complete a command. Inside an Atlas project, type `atlas add re` and press Tab to complete a pack name. Type `atlas add react@` and press Tab to complete a version.

Atlas reads pack names and versions from bundled packs and configured local sources. For GitHub sources, Atlas suggests pins from `atlas.lock.json`. Completion makes no network requests. See the [command reference](https://docs.mivern.ai/atlas/reference/cli/completion) for script output and usage.
