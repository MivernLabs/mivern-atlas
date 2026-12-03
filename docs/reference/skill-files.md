---
title: Skill selections and locks
description: Look up portable skill state and the ownership records Atlas keeps on each machine.
---

Project skill files live at the project root. Personal skill files live in `~/.atlas/`. The manifest and lock both use schema 1 and a `skills` object keyed by the name from `SKILL.md`.

| File | Contents |
| --- | --- |
| `atlas.skills.json` | Source request and host selection, plus the recorded ref, path, resource name or source base when applicable. |
| `atlas.skills.lock.json` | Source identity, optional revision, bundle checksum, cache key and selection checksum. For project skills it also records relative install routes. |
| `.atlas/skill-installs.json` | Machine-local destination and ownership information: each copy's route, folder identity and checksum, and whether Atlas adopted it. Atlas hashes the device, inode and birth time on macOS and Linux. On Linux it also includes the file handle on ext filesystems when available. A sandbox that blocks that call, such as gVisor or a strict seccomp profile, gives the same project a different identity than the host does, so Atlas keeps and adopts the copies that the other one recorded instead of deleting them. On Windows it hashes the volume and 128-bit file ID. When a record uses an earlier identity format, it matches no folder: skill remove keeps the copy and prints its delete command, an update asks you to move the existing skill aside, and a sync that changes nothing records the copy as adopted. |
| `.atlas/skill-cache/` | Cached skill bundles. |
| `.atlas/skill-transactions/` | Records Atlas uses to recover interrupted publication and cleanup. |
| `.atlas/skill-removals/` | Records Atlas uses to recover an interrupted removal. Atlas 0.2.0 does not read them. |
| `.atlas-skill.json` | Atlas marker inside a managed installed skill, with its source, revision and checksum, in the form Atlas 0.2.0 wrote. |

Commit the project manifest, lock and installed skill copies. Keep the matching `.atlas/.gitignore` (or `.gitignore` inside a profile checkout). Atlas uses these shared files to restore skills and local receipts to decide which copies it can retire.

The ignore file keeps `skill-installs.json` out of Git, so a clone starts without install records. Install routes in a lock never count as this machine's records. A copy of the folder made with `cp`, `rsync` or a backup restore includes `skill-installs.json`, and Atlas treats that copy like the machine it came from. Personal sync then restores skills that machine installed with explicit `--host` options, and `atlas skill remove` uses its adoption records.

Atlas deletes only skill copies it can prove it created on this machine, and lists the rest with delete commands for eligible folders and links. Only `.atlas/skill-installs.json` decides. A copy qualifies when its record says Atlas created it at that path rather than adopted it, the folder's identity still equals the record's `identity`, its marker and files match the pin, no remaining host reads it and deleting it neither removes a selected or loaded skill's source folder nor cuts that source's recorded route. A copy that holds a selected or loaded skill's source folder, or a folder or link that a selected skill's recorded route passes through, gets no delete command. The marker and the lock routes grant nothing, because commits, clones, profile copies and syncs carry them to folders Atlas did not create. A copy without a record, as in a fresh clone or a profile copied without its records, stays. Sync records such a copy as adopted, as Atlas 0.2.0 did. Copied records do not help either, because a copied folder has a new identity.

Run `atlas skill add` to refresh a skill from the same source. Run `atlas skill remove` to remove it. To change its source, [remove it and add it again](https://docs.mivern.ai/atlas/guides/install-skills#remove-a-skill-or-change-its-source). Run `atlas sync` to restore a selected copy from its pin. Omit `--offline` if a GitHub bundle still needs to be fetched.
