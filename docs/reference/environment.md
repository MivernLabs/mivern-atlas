---
title: Environment variables
description: Look up the variables Atlas uses for GitHub authentication and host discovery.
---

| Variable | Effect |
| --- | --- |
| `CI` | Turns off the progress spinner when set. An empty value still turns it off. |
| `TERM` | Turns off the progress spinner when its value is `dumb`. |
| `ATLAS_DEBUG` | Set to `1` to print the stack trace and its causes to stderr when a command fails with an error that Atlas does not explain with its own recovery steps. |
| `GH_TOKEN` | First token Atlas checks for GitHub. |
| `GITHUB_TOKEN` | Fallback when `GH_TOKEN` is unset or empty. |
| `PATH` | Atlas uses it to locate `gh`, `git`, and registered host executables. Your shell uses it to locate Atlas. |
| `CODEX_HOME` | Overrides the `.codex` directory for personal Codex instructions and config. The Atlas-installed personal skill destination is `.agents/skills` under the selected home. |
| `COPILOT_HOME` | Overrides the `.copilot` directory for personal Copilot instructions. The Atlas-installed personal skill destination is `.agents/skills` under the selected home. |

When both token variables are empty, Atlas checks the `gh` login for `github.com`. If no token is available, it tries the public API and then Git with HTTPS credential helpers or SSH keys when authentication is required.

By default Atlas uses the operating system's user home. Pass `--home <dir>` with `--scope user` to redirect the profile and its host outputs. The `hosts` command also accepts `--home` in project scope for its detection report.

Without `--home`, relative host overrides resolve from the working directory. With an explicit home, relative overrides resolve from that home and Atlas ignores an override that leads outside it.
