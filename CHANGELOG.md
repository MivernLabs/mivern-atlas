# Changelog

## [Unreleased]

- Add `atlas skill remove <name>`. It removes a skill's selection, lock entry and local install records and deletes the copies Atlas created that match the pin. It keeps every folder Atlas adopted and the skill's own source folder or a folder that contains it, and removes only the marker Atlas added. A folder that replaced the one this machine recorded is not Atlas's, even with the same files and a copied marker. With a missing or stale lock entry it removes the selection and lock entry, keeps every copy and removes the marker from an adopted copy. It refuses an edited copy, accepts `--host` to remove only some hosts, keeps a copy that a linked host folder shares, and accepts `--dry-run` to preview. It journals each deletion with the pin it matched and saves the selection before the lock. The next sync, skill add or skill remove repeats the source folder and ownership checks before it finishes an interrupted removal, and a rerun of the same removal reports success.
- Record adoption in the skill copy's `.atlas-skill.json` marker with `"adopted": true`, so every clone knows the folder belongs to the user. A copy Atlas created keeps the 0.2.0 marker form. For a 0.2.0 marker without the field, this machine's install record decides, and a copy without a record counts as created only when its marker names the exact skill and pin and the lock lists its route. Atlas 0.2.0 reads the new marker and `.atlas/skill-installs.json`, but it refuses to update a copy whose marker says Atlas adopted it.
- Sync in a fresh clone records a committed copy whose route the lock lists as one Atlas created, so a later host change retires it. A copy whose route an older lock omitted stays adopted.
- Keep the install records of this machine separate from the routes a lock lists. Removing or adding one skill no longer turns another skill's lock routes into install records, which made sync install that skill for an inactive host.
- Keep a route that a personal lock from before 0.2.0 lists while its copy exists and no install record covers it. Sync used to drop it when the host was inactive, and skill remove then never found the copy.
- Discard an install or removal record that stopped before Atlas recorded its staging folder, instead of stopping recovery for manual review. Atlas leaves a folder at the staging path because it cannot show that it created it, and doctor lists it for review.
- A crash while Atlas replaces a file can leave a `.atlas-write-*` folder next to that file. Atlas does not delete it, because it cannot show which run created it. Delete it after you confirm that no Atlas process is running.
- Make doctor fail on an edited managed skill copy and on a missing or stale skill lock, with the next step sync gives.
- Restore a personal skill installed with an explicit `--host` on the machine that installed it, even when the profile does not pin or detect that host. Only `.atlas/skill-installs.json` counts as that machine's record. Routes in a lock from an older version do not.
- Treat a pack version that moves a skill to another folder as an update of the same skill. A different folder at the same version stays a different source.
- Read the profile's pin for a personal install of a bundled pack skill, also when the command runs inside a project.
- Show the profile's pinned hosts and their skill destinations in `atlas hosts --scope user`, add a `selected` field to its JSON output, and list `AGENTS.md` for Gemini CLI in project mode. An invalid profile `hosts` array prints a warning and lists detected hosts.
- Delete generated-only scope output in `atlas scope remove` when the checkout has no records for the scope, such as a fresh clone. It keeps an `AGENTS.md` whose section belongs to another scope. It deletes the Claude bridge only when the `AGENTS.md` next to it goes in the same removal or is absent, and keeps it while `AGENTS.md` keeps authored text. Doctor now fails on a scoped section left by a removed scope, and `atlas scope remove` cleans it up. Doctor finds those files with `git ls-files` in a Git work tree, also in hidden folders and nested Atlas projects, and skips folders it cannot read. It resolves `git` from `PATH`, refuses a `git` inside the project, waits up to 10 seconds and skips a path Git lists through a link. Without Git, the walk enters nested Atlas projects too, so both modes find the same scopes.
- Accept an edited managed section once its text equals the section the rules render, so moving the edits into the rules clears the error on the first sync, also in a scope. The error also names the exact discard step.
- Reject `--name` with a usage error for a local directory or GitHub URL in `atlas skill add`.
- Correct the `skill` and `scope` usage text and the help header, and list each form of a command on its own line.

## [0.2.0]

- Follow linked homes and local catalogs while preserving the paths users configured. Read schema 1 manifests and upgrade them to schema 2 on write, including sources with separate guidance and skill paths.
- Add file layout and function spacing rules to the packs, and add the FastAPI pack.
- Group CLI commands, project operations, and tests into domain folders.
- Distribute standalone release binaries and the `@mivernlabs/atlas` npm package. Support Windows on x64 and arm64.
