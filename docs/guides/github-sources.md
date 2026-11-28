---
title: Use a GitHub catalog
description: Register a GitHub catalog at an exact commit and verify that the project syncs offline.
---

Push the descriptors and resources from [your pack catalog](https://docs.mivern.ai/atlas/guides/write-a-pack) to GitHub. Each pack needs a versioned JSON descriptor. For a private repository, set `GH_TOKEN` or `GITHUB_TOKEN` to a token with read access to repository contents. Atlas uses the first nonempty token in that order.

From an initialized project, register a repository and choose a versioned pack. The example uses the Mivern Atlas repository, which requires repository access. The example uses the tag that matches your installed release. Substitute the repository, ref, catalog directory and pack name for your own catalog.

```sh
atlas_ref="v$(atlas --version)"
atlas source add team MivernLabs/mivern-atlas --ref "$atlas_ref" --path packs
atlas add team/docs-writing@1.0.0
atlas sync --offline
```

You can use an `owner/repo` name or the repository's HTTPS GitHub URL. The ref can be a full commit SHA, branch or tag. Use `refs/heads/<name>` or `refs/tags/<name>` to disambiguate names. Omit `--path` if the pack directories are at the repository root.

Atlas resolves the ref when you register the source and writes the exact commit to `atlas.json`. It verifies cached content against the pin and lock. When the cache is cold, run an online `atlas sync` before using offline sync or doctor. A private source needs valid credentials for that fetch. A source for personal guidance uses the same commands with `--scope user`.
