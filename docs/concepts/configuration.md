---
title: Manifests and lockfiles
description: Learn which Atlas files describe your intent and which record the resolved content.
---

The [guidance manifest](https://docs.mivern.ai/reference/manifest) records selected packs and exact versions, optional sources, project scopes and personal host choices. Sourced pack pins also carry the instruction checksum. Atlas writes schema 2 and reads schema 1 for existing setups.

The [guidance lockfile](https://docs.mivern.ai/reference/lockfile) records the version, normalized content checksum and source for every resolved pack. GitHub entries also record the commit. Root and nested scopes have independent lock entries. Keep the manifest, lock and generated guidance together in Git so a checkout can validate the same inputs.

Skills use [their own files](https://docs.mivern.ai/reference/skill-files). Atlas leaves its cache and local install receipts outside the shared state. It can rebuild the cache online and use the shared lock to verify the result.
