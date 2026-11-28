---
title: Skill selections and locks
description: Look up portable skill state and the ownership records Atlas keeps on each machine.
---

Project skill files live at the project root. Personal skill files live in `~/.atlas/`. The manifest and lock both use schema 1 and a `skills` object keyed by the name from `SKILL.md`.

| File | Contents |
| --- | --- |
| `atlas.skills.json` | Source request and host selection, plus the recorded ref, path, resource name or source base when applicable. |
| `atlas.skills.lock.json` | Source identity, optional revision, bundle checksum, cache key and selection checksum. For project skills it also records relative install routes. |
| `.atlas/skill-installs.json` | Machine-local destination and ownership information: each copy's route, folder identity and checksum, and whether Atlas adopted it. |
| `.atlas/skill-cache/` | Cached skill bundles. |
| `.atlas/skill-transactions/` | Records Atlas uses to recover interrupted publication, cleanup or removal. |
| `.atlas-skill.json` | Atlas marker inside a managed installed skill, with its provenance and checksum. A folder Atlas adopted also has `"adopted": true`. |

Commit the project manifest, lock and installed skill copies. Keep the matching `.atlas/.gitignore` (or `.gitignore` inside a profile checkout). Atlas uses these shared files to restore skills and local receipts to decide which copies it can retire.

The ignore file keeps `skill-installs.json` out of Git, so a clone starts without install records. Install routes in a lock never count as this machine's records. A copy of the folder made with `cp`, `rsync` or a backup restore includes `skill-installs.json`, and Atlas treats that copy like the machine it came from. Personal sync then restores skills that machine installed with explicit `--host` options, and `atlas skill remove` uses its adoption records.

Atlas decides who created a copy from the marker first. A marker with `"adopted": true` means Atlas adopted the folder. Atlas 0.2.0 wrote markers without that field, so for such a marker this machine's install record decides. A record that says Atlas adopted the copy keeps it. A record that says Atlas installed it lets Atlas delete it, but only while the folder is the one the record names. A copy without a record, as in a fresh clone, counts as created only when its marker names this exact skill and pin, its files match and the lock lists its route. Atlas 0.2.0 and later list every route they install, and older versions omitted the routes of copies they adopted.

One case remains that no file can settle. When Atlas 0.2.0 adopted a folder on one machine and the folder was committed, a clone sees a marker without the field and no record. If its files still match the pin, `atlas skill remove` in that clone deletes it. Git still has the folder, so `git restore` or `git checkout` brings it back. Before you remove such a skill in a clone, move a folder you made aside or check its history.

Run `atlas skill add` to refresh a skill from the same source. Run `atlas skill remove` to remove it. To change its source, [remove it and add it again](https://docs.mivern.ai/atlas/guides/install-skills#remove-a-skill-or-change-its-source). Run `atlas sync` to restore a selected copy from its pin. Omit `--offline` if a GitHub bundle still needs to be fetched.
