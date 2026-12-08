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
| `CLAUDE_CONFIG_DIR` | Overrides the directory containing Claude Code's user MCP config file (`.claude.json`). Ignored when `--home` is passed. |
| `CLINE_MCP_SETTINGS_PATH` | Overrides the Cline MCP settings file path. Ignored when `--home` is passed. |
| `CLINE_DATA_DIR` | Overrides the Cline data folder (default `<CLINE_DIR>/data`) when Atlas locates Cline's MCP settings file. Ignored when `--home` is passed. |
| `CLINE_DIR` | Overrides `~/.cline` when Atlas locates Cline's data folder and MCP settings file. Ignored when `--home` is passed. |
| `CODEX_HOME` | Overrides the `.codex` directory for personal Codex instructions and config. The Atlas-installed personal skill destination is `.agents/skills` under the selected home. |
| `COPILOT_HOME` | Overrides the `.copilot` directory for personal Copilot instructions and MCP config. The Atlas-installed personal skill destination is `.agents/skills` under the selected home. |
| `GEMINI_CLI_HOME` | Replaces the home directory when Atlas reads Gemini CLI user settings (`.gemini/settings.json`) and trust state for MCP management and `atlas explain`. Ignored when `--home` is passed. |
| `GEMINI_CLI_TRUSTED_FOLDERS_PATH` | Overrides the path to Gemini CLI's `trustedFolders.json` when Atlas checks project folder trust for MCP management. Ignored when `--home` is passed. |
| `GEMINI_CLI_SYSTEM_SETTINGS_PATH` | Overrides the Gemini CLI system `settings.json` path that Atlas inspects for folder trust and Gemini discovery settings. |
| `GEMINI_CLI_SYSTEM_DEFAULTS_PATH` | Overrides the Gemini CLI `system-defaults.json` path that Atlas inspects for folder trust and Gemini discovery settings. |
| `GEMINI_CLI_TRUST_WORKSPACE` | Set to `true` or `false` to override Gemini CLI project folder trust during MCP planning. `GEMINI_RESTRICTED_MODE=true` takes precedence. |
| `GEMINI_RESTRICTED_MODE` | Set to `true` to treat Gemini CLI project folders as untrusted for MCP writes. |
| `GOOSE_PATH_ROOT` | Overrides the Goose user config path to `<root>/config/config.yaml` when set to an absolute path. Ignored when `--home` is passed. |
| `GOOSE_ADDITIONAL_CONFIG_FILES` | Lists additional Goose config files that Atlas reads to warn when one defines an extension Atlas manages. Paths split on `:` on macOS and Linux and on `;` on Windows. Atlas skips this check when `--home` is passed. |
| `EXTENSIONS` | When set, Atlas warns that Goose reads extensions from `EXTENSIONS` instead of the Goose config file. An empty value still triggers the warning. Atlas skips this check when `--home` is passed. |
| `PROGRAMDATA` | Sets the Windows folder for the Goose system config that Atlas checks for overrides (`%PROGRAMDATA%\goose\config.yaml`, default `C:\ProgramData`). Atlas skips this check when `--home` is passed. |
| `XDG_CONFIG_HOME` | Overrides the user MCP config folder for Muse Code and OpenCode on every platform, for Devin Desktop and Goose on macOS and Linux, and for Zed on Linux when set to an absolute path. Ignored when `--home` is passed. |
| `APPDATA` | Overrides the Windows user MCP config folder for Zed, Devin Desktop and Goose when set to an absolute path. Without it, Atlas uses `<home>\AppData\Roaming`. Ignored when `--home` is passed. |

When both token variables are empty, Atlas checks the `gh` login for `github.com`. If no token is available, it tries the public API and then Git with HTTPS credential helpers or SSH keys when authentication is required.

By default Atlas uses the operating system's user home. Pass `--home <dir>` with `--scope user` to redirect the profile and its host outputs. Four commands also accept `--home` without `--scope user`: `hosts` for its detection report, `mcp serve` for personal profile queries and proposals, and `source update` and `source remove` when checking personal skill selections against a project alias.

Without `--home`, relative `CODEX_HOME` and `COPILOT_HOME` overrides resolve from the working directory. With an explicit `--home`, relative overrides resolve from that home and Atlas ignores an override that leads outside it.
