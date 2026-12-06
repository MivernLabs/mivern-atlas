---
title: "Register the MCP server"
description: "Give your coding agent read access to Atlas guidance and diagnostics."
---

From your Atlas project, run the command for your host:

```sh
claude mcp add --scope project atlas -- atlas mcp serve
codex mcp add atlas -- atlas mcp serve
gemini mcp add atlas atlas mcp serve
```

Put `atlas` on the host's PATH or use its absolute path in the registration command. Launch the host from the Atlas project so the server finds the project's configuration. To read a different home for personal queries, pass `--home <dir>` to `atlas mcp serve` in the host configuration.

Ask the agent to explain the guidance for a file, list rules and guidance budgets, or run doctor to check the project. See the [MCP tool reference](https://docs.mivern.ai/atlas/reference/mcp).
