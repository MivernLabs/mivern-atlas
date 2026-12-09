# Mivern Atlas project guidance

Atlas manages agent guidance for projects. Read [the CLI reference](docs/reference/cli/index.md) for command contracts and [the product docs](docs/index.md) for workflows. Read [the authoring guide](contributing/pack-maintenance.md) before editing a pack.

- Use TypeScript and Bun. Keep the CLI entrypoint responsible for arguments and reporting. Keep pack selection, rendering and project file ownership separate.
- Apply the [Node.js CLI Best Practices skill](https://github.com/lirantal/nodejs-cli-apps-best-practices/tree/6a3735f18eca55a0712aef9d3d6017b6b8346f7f/skills/nodejs-cli-best-practices) to CLI work through Bun. Prefer built-in argument parsing, contextual help, actionable errors and structured output for diagnostic commands.
- Keep authored instructions in `.atlas/rules/` and let Atlas render the managed section in root `AGENTS.md`. Catalog updates must preserve pinned versions, and Atlas must report modifications to generated guidance before replacing it.
- Run targeted checks for what changed, such as `bun test <file>` for changed CLI or library behavior and `bun run check` when changing generated catalog, docs, notices or types. CI runs the full `bun run check`, `bun test`, `bun run release:check`, `bun run smoke`, and `bun run atlas doctor` suite. Run checks directly or capture their complete log and exit status before summarizing.
