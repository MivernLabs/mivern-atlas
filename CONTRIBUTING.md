# Contribute to Mivern Atlas

Install dependencies with the Bun version pinned in `package.json`.

```sh
bun install --frozen-lockfile
bun run check
bun run smoke
```

Run the tests for the area you change. CI runs the full suite and the standalone binary smoke test on Linux, macOS and Windows. Keep source files in their domain folders, give each file one responsibility and aim for fewer than 300 lines. Use named exports and blank lines between the steps of a function.

Add a bundled pack under `packs/<name>/` with a descriptor named for its version. For a change to published content, add a new version and keep the old version and its resources available. Regenerate `packs/catalog.generated.ts` with `bun scripts/generate-catalog.ts`. See the [pack maintenance guide](contributing/pack-maintenance.md) for the catalog conventions.

The [design handbook](contributing/design/README.md) records product decisions. The [release guide](contributing/releasing.md) covers release builds and recovery. The [roadmap](contributing/roadmap.md) tracks planned work.

After changing the bundled catalog or CLI help, run `bun scripts/docs/generate.ts` and commit the generated pages. `bun run check` checks that the catalog and pages are current. Edit the other public pages in `docs/` directly. Use the canonical docs URL for links between public pages.
