# Guidance and pack design

Atlas uses the package manager workflow for Markdown guidance. `add` selects a pack, `sync` materializes exact pins, `update` deliberately moves pins and `doctor` shows configuration and output problems.

## Authoring

- Keep shared engineering rules in `core`. Put stack-specific guidance in its own pack and follow the stack the consumer already selected.
- Add a new version for changes to a published pack. Keep old versions in the bundled catalog so an existing pin continues to resolve.
- Give a rule an applicability condition. Add a **Do** and **Avoid** example when the difference shows how to apply the rule. For example, use the existing query client for pagination and avoid creating a parallel request lifecycle.
- Keep project decisions in authored project instructions. Published interfaces follow their compatibility policy. Internal consumers that can move together may move directly.
- Keep user preferences separate from project-generated output. For model routing, use an explicit task choice, then personal preferences, then project model defaults. Projects can ask for independent or multi-model review. Report any part that available and authorized models could not fulfill.

The bundled catalog contains original summaries of the reviewed shared and React rules. A project can also select pinned packs from relative local source directories. Keep local version files immutable. Atlas checks each pin's normalized content checksum before regenerating or updating. Personal profiles, network sources and task skill delivery remain future product surfaces. Markdown packs are data.

## File ownership and recovery

Commit root `atlas.json` and generated `.atlas/AGENTS.md` together. The root `AGENTS.md` is authored content. Atlas creates it only when absent. The checksum on generated guidance detects accidental edits. Run `atlas sync` after an interrupted write to reconcile the generated file with the saved pins. If a process ended abruptly and left `.atlas/.write-lock`, verify no Atlas process is writing before removing that empty directory.
