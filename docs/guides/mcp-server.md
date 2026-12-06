---
title: "Register the MCP server"
description: "Let your coding agent inspect Atlas guidance and propose rule changes for your approval."
---

From your Atlas project, run the command for your host:

```sh
claude mcp add --scope project atlas -- atlas mcp serve
codex mcp add atlas -- atlas mcp serve
gemini mcp add atlas atlas mcp serve
```

## Configure the host

- Put `atlas` on the host's PATH or use its absolute path in the registration command.
- Launch the host from the Atlas project so the server finds the project's configuration.
- Pass `--home <dir>` to `atlas mcp serve` in the host configuration to use a different home for personal rules and diagnostics.

## Use the server

Ask the agent to explain the guidance for a file, list rules and guidance budgets, or run doctor to check the project. See the [MCP tool reference](https://docs.mivern.ai/atlas/reference/mcp).

## Review a rule proposal

Ask your agent to propose a rule and explain why it should change. Atlas stages the full contents of one new or revised Markdown file. If your host supports form elicitation, it shows the target, reason and unified diff. An approval from the form writes the authored rule. Run `atlas sync` to render it, using `--scope user` and the same `--home` override for personal rules.

You can review a pending proposal later. Run these commands from the project root:

```sh
atlas rules proposals
atlas rules approve <id> --dry-run
atlas rules approve <id>
atlas rules decline <id>
```

CLI approval also syncs guidance. Pass `--scope user` and, if the host used it, `--home <dir>` to review personal proposals. Atlas discards declined proposals. If the file has changed since staging, decline the stale proposal and ask for a new one. Atlas lists pending proposals in `atlas doctor` for the selected scope.

| Host and version | Elicitation modes | What to expect |
| --- | --- | --- |
| Claude Code 2.1.337 | Form and URL | `Elicitation` hooks can answer automatically. With `claude -p --permission-prompts none`, Claude Code cancels unanswered prompts. An unattended prompt can run until the tool times out. |
| Codex 0.170.0 | Form and URL | `codex exec` never prompts. Under the default `approval_policy = never`, it declines forms with fields and can auto-accept empty forms on auto-approved servers. Atlas requires an approval field. |
| Copilot CLI 1.0.117 | Form and URL | Copilot CLI supports multi-round-trip requests. `--autopilot` answers elicitation automatically. |
| Gemini CLI 0.71.1 | None | Use the CLI commands to review and approve pending proposals. |

### Host permissions

Proposal approval is not a security barrier. An agent that can write files or run shell commands can edit authored rules or run `atlas rules approve` itself. Elicitation takes its answer from the host UI unless you enable automation that answers prompts, such as a Claude Code `Elicitation` hook or Copilot CLI `--autopilot`. Host permission settings control the agent's access.
