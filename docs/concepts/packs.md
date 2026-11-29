---
title: Packs and versions
description: Understand what a pack contains, how Atlas selects a version and when a pin changes.
---

A pack groups reusable instructions, skills or both. A [descriptor](https://docs.mivern.ai/atlas/guides/write-a-pack) identifies the pack, its exact version and its resources. Atlas includes a [bundled catalog](https://docs.mivern.ai/atlas/packs). You can also register local and GitHub catalogs. Run `atlas packs` to list available packs, their latest versions and your selections.

Atlas selects the latest available version when you first add a pack without a version. Add an explicit version with `name@version`, or use `alias/name@version` for a sourced pack. Add several new packs together with a command such as `atlas add react typescript`. When you add one already selected pack without a version, Atlas keeps its pin. Use [update](https://docs.mivern.ai/atlas/guides/update-packs) to advance the selected packs together.

A version identifies fixed content. Keep earlier resources available so existing pins continue to resolve. Atlas checks instruction digests while resolving pins and reports a mismatch if published instruction text changes under the same version.

A pack selection controls the rules Atlas renders. A skill installation has its own selection, checksum and version or commit. This lets a project use a pack's rules without installing its skills, or install a skill without adding the pack to its guidance.
