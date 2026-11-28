---
title: Skill selections and locks
description: Look up portable skill state and the ownership records Atlas keeps on each machine.
---

Project skill files live at the project root. Personal skill files live in `~/.atlas/`. The manifest and lock both use schema 1 and a `skills` object keyed by the name from `SKILL.md`.

| File | Contents |
| --- | --- |
| `atlas.skills.json` | Source request and host selection, plus the recorded ref, path, resource name or source base when applicable. |
| `atlas.skills.lock.json` | Source identity, optional revision, bundle checksum, cache key and selection checksum. For project skills it also records relative install routes. |
| `.atlas/skill-installs.json` | Machine-local destination and ownership information, including adopted copies and whether each one already had an Atlas marker when Atlas adopted it. |
| `.atlas/skill-cache/` | Cached skill bundles. |
| `.atlas/skill-transactions/` | Records Atlas uses to recover interrupted publication, cleanup or removal. |
| `.atlas-skill.json` | Atlas marker inside a managed installed skill, with its provenance and checksum. |

Commit the project manifest, lock and installed skill copies. Keep the matching `.atlas/.gitignore` (or `.gitignore` inside a profile checkout). Atlas uses these shared files to restore skills and local receipts to decide which copies it can retire.

The ignore file keeps `skill-installs.json` out of Git, so a clone starts without install records. Install routes in a lock never count as this machine's records. A copy of the folder made with `cp`, `rsync` or a backup restore includes `skill-installs.json`, and Atlas treats that copy like the machine it came from. Personal sync then restores skills that machine installed with explicit `--host` options, and `atlas skill remove` uses its adoption records.

Run `atlas skill add` to refresh a skill from the same source. Run `atlas skill remove` to remove it. To change its source, [remove it and add it again](https://docs.mivern.ai/atlas/guides/install-skills#remove-a-skill-or-change-its-source). Run `atlas sync` to restore a selected copy from its pin. Omit `--offline` if a GitHub bundle still needs to be fetched.
