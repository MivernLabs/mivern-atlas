# Changelog

## [Unreleased]

- Add `atlas skill remove <name>`. It removes a skill's selection, lock entry and local install records and deletes the managed copies that match the pin. It refuses an edited copy, accepts `--host` to remove only some hosts and `--dry-run` to preview, and journals each deletion so the next sync, skill add or skill remove finishes an interrupted removal.
- Make doctor fail on an edited managed skill copy and on a missing or stale skill lock, with the next step sync gives.
- Restore a personal skill installed with an explicit `--host` on the machine that installed it, even when the profile does not pin or detect that host.
- Treat a pack version that moves a skill to another folder as an update of the same skill.
- Read the profile's pin for a personal install of a bundled pack skill, also when the command runs inside a project.
- Show the profile's pinned hosts and their skill destinations in `atlas hosts --scope user`, add a `selected` field to its JSON output, and list `AGENTS.md` for Gemini CLI in project mode.
- Delete generated-only scope output in `atlas scope remove` when the checkout has no records for the scope, such as a fresh clone. Doctor now fails on a scoped section left by a removed scope, and `atlas scope remove` cleans it up.
- Accept an edited managed section once its text equals the section the rules render, so moving the edits into the rules clears the error. The error also names the exact discard step.
- Reject `--name` with a usage error for a local directory or GitHub URL in `atlas skill add`.
- Correct the `skill` and `scope` usage text and the help header.

## [0.2.0]

- Follow linked homes and local catalogs while preserving the paths users configured. Read schema 1 manifests and upgrade them to schema 2 on write, including sources with separate guidance and skill paths.
- Add file layout and function spacing rules to the packs, and add the FastAPI pack.
- Group CLI commands, project operations, and tests into domain folders.
- Distribute standalone release binaries and the `@mivernlabs/atlas` npm package. Support Windows on x64 and arm64.
