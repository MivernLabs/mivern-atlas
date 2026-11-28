# Changelog

## [Unreleased]

- Add `atlas skill remove <name>`. It removes a skill's selection, lock entry and local install records and deletes the copies Atlas created that match the pin. It keeps a folder that had no Atlas marker when Atlas adopted it, a copy an older version adopted and the skill's own source folder, and removes only the marker Atlas added. With a missing or stale lock entry it removes the selection and lock entry and keeps every copy. It refuses an edited copy, accepts `--host` to remove only some hosts, keeps a copy that a linked host folder shares, and accepts `--dry-run` to preview. It journals each deletion and saves the selection before the lock, so the next sync, skill add or skill remove finishes an interrupted removal.
- Record whether an adopted skill copy already had an Atlas marker, in a new `markedBeforeAdoption` field of `.atlas/skill-installs.json`.
- Discard an install or removal record that stopped before Atlas recorded its empty staging folder, instead of stopping recovery for manual review.
- Make doctor fail on an edited managed skill copy and on a missing or stale skill lock, with the next step sync gives.
- Restore a personal skill installed with an explicit `--host` on the machine that installed it, even when the profile does not pin or detect that host. Only `.atlas/skill-installs.json` counts as that machine's record. Routes in a lock from an older version do not.
- Treat a pack version that moves a skill to another folder as an update of the same skill. A different folder at the same version stays a different source.
- Read the profile's pin for a personal install of a bundled pack skill, also when the command runs inside a project.
- Show the profile's pinned hosts and their skill destinations in `atlas hosts --scope user`, add a `selected` field to its JSON output, and list `AGENTS.md` for Gemini CLI in project mode. An invalid profile `hosts` array prints a warning and lists detected hosts.
- Delete generated-only scope output in `atlas scope remove` when the checkout has no records for the scope, such as a fresh clone. It keeps an `AGENTS.md` whose section belongs to another scope, and without records it deletes the bridge only together with its `AGENTS.md`. Doctor now fails on a scoped section left by a removed scope, and `atlas scope remove` cleans it up. Doctor finds those files with `git ls-files` in a Git work tree, also in hidden folders and nested Atlas projects, and skips folders it cannot read.
- Accept an edited managed section once its text equals the section the rules render, so moving the edits into the rules clears the error on the first sync, also in a scope. The error also names the exact discard step.
- Reject `--name` with a usage error for a local directory or GitHub URL in `atlas skill add`.
- Correct the `skill` and `scope` usage text and the help header, and list each form of a command on its own line.

## [0.2.0]

- Follow linked homes and local catalogs while preserving the paths users configured. Read schema 1 manifests and upgrade them to schema 2 on write, including sources with separate guidance and skill paths.
- Add file layout and function spacing rules to the packs, and add the FastAPI pack.
- Group CLI commands, project operations, and tests into domain folders.
- Distribute standalone release binaries and the `@mivernlabs/atlas` npm package. Support Windows on x64 and arm64.
