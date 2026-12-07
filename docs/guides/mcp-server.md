---
title: "Register the MCP server"
description: "Let your coding agent inspect Atlas guidance and propose rule changes for your approval."
---

From your Atlas project root, let Atlas register the server across your supported hosts in one command, or run the registration command for a specific host:

```sh
atlas mcp add atlas -- atlas mcp serve
```

Pass `--scope user` to register the server for user-scoped hosts such as Codex and Copilot CLI. See [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for supported hosts and scopes.

To register the server directly through a host CLI, run the command for your host:

```sh
claude mcp add --scope project atlas -- atlas mcp serve
codex mcp add atlas -- atlas mcp serve
gemini mcp add atlas atlas -- mcp serve
copilot mcp add atlas -- atlas mcp serve
```

`copilot mcp add` writes `~/.copilot/mcp-config.json` in user scope. Copilot CLI also reads a project `.mcp.json` created for Claude Code in trusted repositories.

## Configure the host

- Put `atlas` on the host's PATH or use its absolute path in the registration command.
- Launch the host from the Atlas project so the server finds the project's configuration.
- Pass `--home <dir>` to `atlas mcp serve` in the host configuration to use a different home for personal rules and diagnostics.

## Use the server

Ask the agent to explain the guidance for a file, list rules and guidance budgets, or run doctor to check the project. See the [MCP tool reference](https://docs.mivern.ai/atlas/reference/mcp).

## Review a rule proposal

Ask your agent to propose a rule and explain why it should change. Atlas stages the full contents of one new or revised Markdown file in `.atlas/proposals/` and can update `.atlas/.gitignore` to keep proposals local. If your host supports form elicitation, the host shows the target, reason and unified diff. When you approve in the form, Atlas writes the authored rule and removes the proposal. Run `atlas sync` to render the rule. For personal rules, pass `--scope user` and the same `--home <dir>` override the host used.

You can review a pending proposal later. Run these commands from the project root:

```sh
atlas rules proposals
atlas rules approve <id> --dry-run
atlas rules approve <id>
atlas rules decline <id>
```

`atlas rules approve` also syncs guidance. Pass `--scope user` and, if the host used it, `--home <dir>` to review personal proposals. Submit the form with `approve` set to `false` or run `atlas rules decline <id>` to discard a proposal. If the host declines the form, Atlas keeps the proposal pending because some hosts decline prompts automatically. If the file changed after staging, decline the stale proposal and ask for a new one. `atlas doctor` reports the count of pending proposals for the selected scope.

The approval form expires after 10 minutes. Use the CLI commands after that. On protocol revision `2025-11-25`, Atlas returns a `pending` result when the form times out. On `2026-07-28`, the SDK rejects the expired approval with `InvalidParams` and the proposal stays pending. A form shows up to 8,000 characters of the diff. When a diff is longer, the proposal stays pending and the form gives the `--dry-run` command to inspect the full change. Review and approve it in the CLI.

| Host and version | Elicitation modes | What to expect |
| --- | --- | --- |
| Claude Code 2.1.337 | Form and URL | `Elicitation` hooks can answer prompts automatically. With `claude -p --permission-prompts none`, Claude Code cancels unanswered prompts. Without an `onElicitation` handler, the Claude Agent SDK declines forms automatically, and Atlas keeps the proposal pending. |
| Codex 0.170.0 | Form and URL | `codex exec` never prompts. Under the default `approval_policy = never`, `codex exec` declines forms with fields and can auto-accept empty forms on auto-approved servers. Atlas requires an approval field, so an automatic decline leaves the proposal pending. |
| Copilot CLI 1.0.117 | Form and URL | Copilot CLI supports multi-round-trip requests. `--autopilot` answers elicitation prompts automatically. |
| Gemini CLI 0.71.1 | None | Use the CLI commands to review and approve pending proposals. |

### Host permissions

Proposal approval is not a security barrier. An agent that can write files or run shell commands can edit authored rules or run `atlas rules approve` itself. Elicitation reads your answer from the host UI unless you enable automation such as a Claude Code `Elicitation` hook or Copilot CLI `--autopilot`. Host permission settings control the agent's access.
