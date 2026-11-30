Print the completion script for one shell to stdout. Add the corresponding line to your startup file and open a new shell.

| Shell | Startup file | Line to add |
| --- | --- | --- |
| Bash | `~/.bashrc` | `source <(atlas completion bash)` |
| Zsh | `~/.zshrc` | `autoload -Uz compinit && compinit -D && source <(atlas completion zsh)` |
| Fish | `~/.config/fish/config.fish` | `atlas completion fish \| source` |
| PowerShell | `$PROFILE` | `atlas completion powershell \| Out-String \| Invoke-Expression` |

Atlas does not edit startup files.

In an Atlas project, completion uses bundled packs, configured local sources and GitHub pins in `atlas.lock.json`. Type a pack name followed by `@` to see available versions. Completion also suggests configured paths, host IDs and scope names where the command accepts them.
