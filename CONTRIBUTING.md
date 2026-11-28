# Contribute to Mivern Atlas

Install dependencies with the Bun version pinned in `package.json`.

```sh
bun install --frozen-lockfile
bun run atlas --help
bun test
bun run check
bun run build
bun run smoke
bun run release:check
node --test test/release/*.node.mjs
bun run atlas doctor
```

Run the tests for the area you change. CI runs checks, Bun tests and the standalone binary smoke test on Linux, macOS and Windows. The smoke command includes the build. CI runs the Node launcher test on all three platforms and the Node draft release test on Linux. Keep source files in their domain folders, give each file one responsibility and aim for fewer than 300 lines. Use named exports and blank lines between the steps of a function.

Add a bundled pack under `packs/<name>/` with a descriptor named for its version. Add the new pack to `groups` in `scripts/docs/packs.ts`. For a change to published content, add a new version and keep the old version and its resources available. Regenerate `packs/catalog.generated.ts` with `bun scripts/generate-catalog.ts`. See the [pack maintenance guide](contributing/pack-maintenance.md) for the catalog conventions.

The [design handbook](contributing/design/README.md) records product decisions. The [release guide](contributing/releasing.md) covers release builds and recovery. The [roadmap](contributing/roadmap.md) tracks planned work.

After changing the bundled catalog, CLI help or CLI page prose in `scripts/docs/cli/`, run `bun scripts/docs/generate.ts` and commit the generated pages. `bun run check` checks generated pages, docs links and Atlas release version references. Edit the release index and install sources in `scripts/docs/pages/`. The generator fills the release version from `package.json`. Edit the other public pages in `docs/` directly. Use the canonical docs URL for links between public pages.
