---
title: Skills
description: Understand skill bundles, host routing, checksums and install ownership.
---

A skill is a directory with `SKILL.md` and any supporting files. Atlas copies the bundle to directories read by selected hosts. It records the selection and pin separately from guidance. Atlas copies up to 512 files and 16 MiB per skill. GitHub sources allow at most 1 MiB per file. Use regular files and real folders. Atlas rejects symlinks. It preserves local executable bits and installs GitHub Contents downloads as regular files without executable bits. Installation copies files without running them.

Atlas chooses the fewest eligible directories that cover the selected hosts. Project installs default to all supported hosts. Personal installs without explicit `--host` use the profile's host selection or host detection. See the [host matrix](https://docs.mivern.ai/atlas/reference/hosts).

Atlas marks managed copies and records local ownership. To adopt a copy means to take over a matching folder that already exists, without replacing its files. When Atlas adopts a folder it did not create, it writes `"adopted": true` into the folder's `.atlas-skill.json` marker. The marker travels with the folder through Git, so every clone knows the folder belongs to you. A copy Atlas created has a marker without that field. A fresh checkout takes over a committed copy at a recorded install path after verifying its marker and complete tree, and treats it as one Atlas created. To retire a copy means to remove it when its destination is no longer needed. When targets change, Atlas retires only copies it created that still match its records. It keeps adopted copies.

Doctor checks for missing, edited and duplicate copies and for a missing or stale skill lock. It fails on an edited `SKILL.md` or supporting file and on a moved skill lock with the same next step sync gives. To resolve a local edit conflict, follow the [recovery steps](https://docs.mivern.ai/atlas/guides/recovery).

Use [the installation guide](https://docs.mivern.ai/atlas/guides/install-skills) to add, refresh or remove a skill. `atlas skill remove` deletes only copies that Atlas created and that match the pin, refuses an edited copy and journals each deletion so an interrupted removal can finish. It keeps every folder Atlas adopted and the skill's own source folder or a folder that contains it, and removes only the marker Atlas added.
