Print the completion script for one shell to stdout. Use `bash`, `zsh`, `fish` or `powershell` for `<shell>`. Atlas exits with code 2 if the shell is missing or unknown.

| Shell | Startup file | Line to add |
| --- | --- | --- |
| Bash | `~/.bashrc` | `eval "$(atlas completion bash)"` |
| Zsh | `~/.zshrc` | `autoload -Uz compinit && compinit && source <(atlas completion zsh)` |
| Fish | `~/.config/fish/config.fish` | `atlas completion fish \| source` |
| PowerShell | `$PROFILE` | `atlas completion powershell \| Out-String \| Invoke-Expression` |

Atlas does not edit startup files. Add the line for your shell to its startup file. Open a new shell to load it.

In an Atlas project, completion uses bundled packs, configured local sources and GitHub pins in `atlas.lock.json`. Type a pack name followed by `@` to see available versions. Completion also suggests configured paths, host IDs and scope names where the command accepts them.
