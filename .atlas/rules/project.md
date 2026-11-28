# Mivern Atlas project guidance

Atlas manages agent guidance for projects. Read [the CLI reference](docs/reference/cli/index.md) for command contracts and [the product docs](docs/index.md) for workflows. Read [the authoring guide](contributing/pack-maintenance.md) before editing a pack.

- Use TypeScript and Bun. Keep the CLI entrypoint responsible for arguments and reporting. Keep pack selection, rendering and project file ownership separate.
- Apply the [Node.js CLI Best Practices skill](https://github.com/lirantal/nodejs-cli-apps-best-practices/tree/6a3735f18eca55a0712aef9d3d6017b6b8346f7f/skills/nodejs-cli-best-practices) to CLI work through Bun. Prefer built-in argument parsing, contextual help, actionable errors and structured output for diagnostic commands.
- Work through a complete command from invocation to output. Reuse standard library facilities for argument parsing and file operations.
- Keep authored instructions in `.atlas/rules/` and let Atlas render the managed section in root `AGENTS.md`. Catalog updates must preserve pinned versions, and Atlas must report modifications to generated guidance before replacing it.
- Use focused command or library tests for changed CLI behavior. Run `bun run check`, `bun test`, and `bun run build` for changes affecting the CLI. Run checks directly or capture their complete log and exit status before summarizing.
- Apply relevant skills through the selected stack. Resolve delegation models from an explicit task choice, then the contributor's personal profile, then project defaults. Report any requested review the available models could not provide.
