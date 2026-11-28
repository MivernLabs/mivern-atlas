---
title: Skills
description: Understand skill bundles, host routing, checksums and install ownership.
---

A skill is a directory with `SKILL.md` and any supporting files. Atlas copies the bundle to directories read by selected hosts. It records the selection and pin separately from guidance. Atlas copies up to 512 files and 16 MiB per skill. It preserves local executable bits and installs GitHub Contents downloads as regular files without executable bits. Installation copies files without running them.

Atlas chooses the fewest eligible directories that cover the selected hosts. Project installs default to all supported hosts. Personal installs without explicit `--host` use the profile's host selection or host detection. See the [host matrix](https://docs.mivern.ai/reference/hosts).

Atlas marks managed copies and records local ownership. It can adopt an identical copy and reports a conflict for a differing unmanaged copy or a modified managed copy. A fresh checkout can adopt an exact copy at a recorded route after verifying its marker and complete tree. When host targets change, Atlas keeps adopted copies and retires only copies it recorded creating that still match its records.

Use [the installation guide](https://docs.mivern.ai/guides/install-skills) to add or refresh a skill.
