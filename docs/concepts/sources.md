---
title: Pack sources
description: Compare bundled packs, local catalogs and catalogs pinned to GitHub commits.
---

A source tells Atlas where to resolve a pack name and version.

| Source | Name in commands | Availability |
| --- | --- | --- |
| Bundled catalog | `core` | Included in the Atlas build. |
| Local catalog | `team/review` | Read from a folder at the configured path. |
| GitHub catalog | `team/review` | Read from a repository at one recorded commit. |

The prefix on a sourced pack is the alias registered in `atlas.json`. Source aliases belong to a project or personal profile and are available to that manifest's pack selections. You can also add a local descriptor file directly. Atlas records a generated alias pointing to its catalog directory.

A GitHub catalog's commit and a pack's version inside that commit are separate pins. Moving a branch or tag on GitHub leaves the registered commit unchanged. A warmed cache lets offline sync restore verified GitHub content. A local catalog must remain available at its configured route.

See [local catalogs](https://docs.mivern.ai/atlas/guides/local-sources) or [GitHub catalogs](https://docs.mivern.ai/atlas/guides/github-sources) for setup.
