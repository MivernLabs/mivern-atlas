# Mivern Atlas project guidance

Atlas manages agent guidance for projects. Read [the CLI reference](docs/reference/cli/index.md) for command contracts and [the product docs](docs/index.md) for workflows. Read [the authoring guide](contributing/pack-maintenance.md) before editing a pack.

- Use TypeScript and Bun. Keep the CLI entrypoint responsible for arguments and reporting. Keep pack selection, rendering and project file ownership separate.
- Apply the [Node.js CLI Best Practices skill](https://github.com/lirantal/nodejs-cli-apps-best-practices/tree/6a3735f18eca55a0712aef9d3d6017b6b8346f7f/skills/nodejs-cli-best-practices) to CLI work through Bun. Prefer built-in argument parsing, contextual help, actionable errors and structured output for diagnostic commands.
- Keep authored instructions in `.atlas/rules/` and let Atlas render the managed section in root `AGENTS.md`. Catalog updates must preserve pinned versions, and Atlas must report modifications to generated guidance before replacing it.
- Run `bun test <file>` for changed CLI or library behavior. Run `bun run check` when changing the generated catalog, docs, notices or types. Run `bun run release:check` or `bun run smoke` for build or release changes. For guidance changes, run `bun run atlas doctor` and check the Antigravity budget row. Without a `hosts` list, an overage only warns and exits 0. CI runs the full suite in `.github/workflows/ci.yml`.
