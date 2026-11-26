# Guidance and pack design

Atlas uses the package manager workflow for Markdown guidance. `add` selects a pack, `sync` materializes exact pins, `update` deliberately moves pins and `doctor` shows configuration and output problems.

## Authoring

- Keep shared engineering rules in `core`. Put stack-specific guidance in its own pack and follow the stack the consumer already selected.
- Add a new version for changes to a published pack. Keep old versions in the bundled catalog so an existing pin continues to resolve.
- Give a rule an applicability condition. Add a **Do** and **Avoid** example when the difference shows how to apply the rule. For example, use the existing query client for pagination and avoid creating a parallel request lifecycle.
- Keep project decisions in regular Markdown files under `.atlas/rules/`. Name the pack rule and its replacement when a project deliberately overrides one. Published interfaces follow their compatibility policy. Internal consumers that can move together may move directly.
- Keep user preferences separate from project-generated output. For model routing, use an explicit task choice, then personal preferences, then project model defaults. Projects can ask for independent or multi-model review. Report any part that available and authorized models could not fulfill.

The bundled catalog carries the reusable rules from the Mivern projects' instruction files, organized by responsibility. Atlas also resolves local directories, direct descriptors and GitHub sources pinned to a commit. A descriptor at `packs/<name>/<version>.json` declares resources relative to its pack directory. Instruction resources materialize in descriptor order. Skill resources name directories containing `SKILL.md` and supporting files. Atlas installs them through `atlas skill add`. Run `bun scripts/generate-catalog.ts` after changing bundled descriptors or their skills and commit the generated index.

Keep version files immutable. Atlas checks each pin's normalized instruction checksum before regenerating or updating. Each installed skill has a separate provenance and checksum marker. Atlas records selections in `atlas.skills.json` and pins each resource bundle and its exact install paths in `atlas.skills.lock.json`. When a covering set changes, Atlas removes obsolete copies only from those recorded paths and only after verifying their complete contents. Project files live at the project root. Personal files live under the user profile's `.atlas/`. User guidance uses a separate manifest and pack lock in the same profile directory.

## File ownership and recovery

Commit root `atlas.json`, `atlas.lock.json`, `AGENTS.md`, and authored rules in `.atlas/rules/` together. Atlas owns the section between the two `atlas:begin` and `atlas:end` comments. Its checksum covers the section body with LF line endings. Atlas preserves the bytes outside the markers. Move edits to the managed section into the rule files, restore the section, and run `atlas sync`.

Atlas reads regular `.atlas/rules/*.md` files in filename order, followed by pinned packs in manifest order. The lock covers the packs. With a clean managed section, changing a rule only requires `atlas sync`. `atlas doctor` checks for stale guidance, a missing Claude bridge, and host size limits.

Run `atlas sync` after an interrupted write to reconcile the lock and guidance with the saved pins. If a process ended abruptly and left `.atlas/.write-lock` or `.atlas/.skill-write-lock`, verify no Atlas process is writing before removing the empty lock directory. Sync recovers verified skill backups using records under `.atlas/skill-transactions/`. Doctor warns about staging left by older versions and directories without a matching transaction record. Inspect those directories manually.

## Per-path project guidance

Put instructions for a selected folder in `.atlas/scopes/<scope>/*.md`. The folder's rules take precedence over its pack rules when they conflict. Atlas reads only immediate Markdown files for each rule directory. In the scope rule tree, a directory matching a nested project directory belongs to that nested path. The root `.atlas/rules/` directory is flat.

Scoped `AGENTS.md` uses the same checksummed markers and byte-preserving replacement as the root. A generated scoped `CLAUDE.md` carries an ownership comment and imports `@AGENTS.md`. To use your own Claude instructions, keep the import in the folder's `CLAUDE.md` or add `@../AGENTS.md` to its `.claude/CLAUDE.md`. When removing a scope, Atlas keeps a changed bridge and any authored text around the scoped section. Restore an edited managed section before removing it, just as for sync.

## Personal profiles

`atlas init --scope user` creates the profile in `~/.atlas/` and scaffolds `~/.atlas/rules/personal.md`. Author preferences in `~/.atlas/rules/*.md`. Set `hosts` in `~/.atlas/atlas.json` to select explicit targets. When that field is absent, Atlas detects hosts at each sync. Paths in personal pack sources resolve from the selected home. Use `--home <dir>` to select a different home for the manifest, lock, cache, and host instructions. `CODEX_HOME` and `COPILOT_HOME` overrides outside an explicitly selected home are ignored for that invocation.

Atlas preserves authored text in user instruction files and reserves Cline's `~/.cline/rules/atlas.md` for the managed section. Keep Cline-specific authored text in a separate rule file. Gemini CLI imports shared guidance from `~/.gemini/AGENTS.md` through `~/.gemini/GEMINI.md`. Atlas writes Codex guidance to `AGENTS.override.md` when it exists and is nonempty. Otherwise it writes to `AGENTS.md`. Atlas inserts a missing top-level `project_doc_max_bytes = 65536`. Doctor warns when the value is invalid or below 65536. See the [host matrix](design/hosts.md) for the remaining paths and discovery details.
