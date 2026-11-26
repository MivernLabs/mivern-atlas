# Guidance and pack design

Atlas uses the package manager workflow for Markdown guidance. `add` selects a pack, `sync` materializes exact pins, `update` deliberately moves pins and `doctor` shows configuration and output problems.

## Authoring

- Keep shared engineering rules in `core`. Put stack-specific guidance in its own pack and follow the stack the consumer already selected.
- Add a new version for changes to a published pack. Keep old versions in the bundled catalog so an existing pin continues to resolve.
- Give a rule an applicability condition. Add a **Do** and **Avoid** example when the difference shows how to apply the rule. For example, use the existing query client for pagination and avoid creating a parallel request lifecycle.
- Keep project decisions in authored project instructions. Published interfaces follow their compatibility policy. Internal consumers that can move together may move directly.
- Keep user preferences separate from project-generated output. For model routing, use an explicit task choice, then personal preferences, then project model defaults. Projects can ask for independent or multi-model review. Report any part that available and authorized models could not fulfill.

The bundled catalog carries the reusable rules from the Mivern projects' instruction files, organized by responsibility. Atlas also resolves local directories, direct descriptors and GitHub sources pinned to a commit. A descriptor at `packs/<name>/<version>.json` declares resources relative to its pack directory. Instruction resources materialize in descriptor order. Skill resources name directories containing `SKILL.md` and supporting files. Atlas installs them through `atlas skill add`. Run `bun scripts/generate-catalog.ts` after changing bundled descriptors or their skills and commit the generated index.

Keep version files immutable. Atlas checks each pin's normalized instruction checksum before regenerating or updating. Each Atlas-installed skill owns a separate provenance and checksum marker. The command records its selection and exact resource bundle in `atlas.skills.json` and `atlas.skills.lock.json`. Project files live at the project root. Personal files live under the user profile's `.atlas/`. User instruction profiles remain a separate milestone.

## File ownership and recovery

Commit root `atlas.json`, `atlas.lock.json`, and generated `.atlas/AGENTS.md` together. The root `AGENTS.md` is authored content. Atlas creates it only when absent. The checksum on generated guidance detects accidental edits. Run `atlas sync` after an interrupted write to reconcile the lock and generated file with the saved pins. If a process ended abruptly and left `.atlas/.write-lock`, verify no Atlas process is writing before removing that empty directory.
