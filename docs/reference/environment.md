---
title: Environment variables
description: Look up the variables Atlas uses for GitHub authentication and host discovery.
---

| Variable | Effect |
| --- | --- |
| `CI` | Turns off the progress spinner when set. An empty value still turns it off. |
| `TERM` | Turns off the progress spinner when its value is `dumb`. |
| `ATLAS_DEBUG` | Set to `1` to print the stack trace and its causes to stderr when a command fails with an error that Atlas does not explain with its own recovery steps. |
| `GH_TOKEN` | First choice for the GitHub Contents API. |
| `GITHUB_TOKEN` | Fallback when `GH_TOKEN` is unset or empty. |
| `PATH` | Used to detect registered host executables and to find the Atlas binary in your shell. |
| `CODEX_HOME` | Overrides the `.codex` directory for personal Codex instructions and config. The Atlas-installed personal skill destination is `.agents/skills` under the selected home. |
| `COPILOT_HOME` | Overrides the `.copilot` directory for personal Copilot instructions. The Atlas-installed personal skill destination is `.agents/skills` under the selected home. |
| `NODE_AUTH_TOKEN` | Used by npm when your `.npmrc` references it for GitHub Packages. This setting configures installation. |

By default Atlas uses the operating system's user home. Pass `--home <dir>` with `--scope user` to redirect the profile and its host outputs. The `hosts` command also accepts `--home` in project scope for its detection report.

Without `--home`, relative host overrides resolve from the working directory. With an explicit home, relative overrides resolve from that home and Atlas ignores an override that leads outside it.
