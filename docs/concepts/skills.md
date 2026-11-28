---
title: Skills
description: Understand skill bundles, host routing, checksums and install ownership.
---

A skill is a directory with `SKILL.md` and any supporting files. Atlas copies the bundle to directories read by selected hosts. It records the selection and pin separately from guidance. Atlas copies up to 512 files and 16 MiB per skill. GitHub sources allow at most 1 MiB per file. Use regular files and real folders. Atlas rejects symlinks. It preserves local executable bits and installs GitHub Contents downloads as regular files without executable bits. Installation copies files without running them.

Atlas chooses the fewest eligible directories that cover the selected hosts. Project installs default to all supported hosts. Personal installs without explicit `--host` use the profile's host selection or host detection. See the [host matrix](https://docs.mivern.ai/atlas/reference/hosts).

Atlas writes a `.atlas-skill.json` marker into each managed copy and records each install in `.atlas/skill-installs.json` on the machine that ran it. To adopt a copy means to take over a matching folder that already exists, without replacing its files. To retire a copy means to remove it when its destination is no longer needed.

Atlas deletes only skill copies it can prove it created on this machine. A copy qualifies when this machine's install record says Atlas created it at that path rather than adopted it, the folder's identity still equals the recorded one, its files match the pin, no remaining host reads it and it is not the skill's source folder. The marker and the lock never qualify a copy, because commits, clones, profile copies and syncs carry them to folders Atlas did not create. Atlas keeps every other copy: a copy in a fresh clone, a copy in a profile copied without its records, a folder it adopted, a folder whose identity changed and a copy with no record. It names each kept path with the command that deletes it: `git rm -r <path>` when Git tracks it, `rm -r <path>` on macOS and Linux, and `Remove-Item -Recurse <path>` on Windows. Sync in a fresh checkout takes over a committed copy after it verifies the marker and the complete tree, and records it as adopted, because nothing on that machine shows that Atlas created it. An update of an adopted copy replaces its files inside the same folder and keeps it recorded as adopted.

Doctor checks for missing, edited and duplicate copies and for a missing or stale skill lock. It warns about a folder that still holds an Atlas marker in a host folder the skill is no longer selected for, with the command that deletes it. It fails on an edited `SKILL.md` or supporting file and on a moved skill lock with the same next step sync gives. To resolve a local edit conflict, follow the [recovery steps](https://docs.mivern.ai/atlas/guides/recovery).

Use [the installation guide](https://docs.mivern.ai/atlas/guides/install-skills) to add, refresh or remove a skill. `atlas skill remove` follows the same rule. It refuses an edited copy that Atlas created and journals each deletion so an interrupted removal can finish.
