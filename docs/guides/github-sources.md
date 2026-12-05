---
title: Use a GitHub catalog
description: Register a GitHub catalog at an exact commit and verify that the project syncs offline.
---

Push the descriptors and resources from [your pack catalog](https://docs.mivern.ai/atlas/guides/write-a-pack) to GitHub. Each pack needs a versioned JSON descriptor.

For a private repository, Atlas checks these credential sources in order.

1. The first nonempty value in `GH_TOKEN` or `GITHUB_TOKEN`. The token needs read access to repository contents.
2. The active `gh` login for `github.com`.
3. Git over HTTPS with your configured credential helpers, then Git over SSH with your existing keys or SSH agent. SSH needs a trusted GitHub host key. Atlas uses your configured SSH command and adds noninteractive options. PuTTY Plink and TortoisePlink use batch mode, which refuses unknown host keys without prompting.

Without a token, Atlas tries the public GitHub API before starting Git. If GitHub rejects a token, fix or remove the credential named in the error and retry. Atlas never prompts for credentials.

Atlas accepts Git URL rewrites that stay on the same repository and protocol on GitHub. It accepts SSH on `ssh.github.com:443`. It skips a protocol if a rewrite points to a different host, repository, or protocol.

Git reads use a shallow fetch with a 20-second subprocess deadline. Atlas checks the fetched pack against 64 MiB after Git exits, then sums the expanded blob sizes under the selected catalog or skill path against the same limit. The GitHub API archive limit instead applies to the whole repository archive. A branch lookup can succeed without fetching a pack. A tag or exact SHA lookup fetches the snapshot for verification, so it can exceed the limit even when a branch lookup succeeds. Reading a catalog or skill also fetches the snapshot.

From an initialized project, register a repository and choose a versioned pack. The example uses the Mivern Atlas repository, which requires repository access. The example uses the tag that matches your installed release. Substitute the repository, ref, catalog directory and pack name for your own catalog.

```sh
atlas_ref="v$(atlas --version)"
atlas source add team MivernLabs/mivern-atlas --ref "$atlas_ref" --path packs
atlas add team/docs-writing@1.0.0
atlas sync --offline
```

You can use an `owner/repo` name or the repository's HTTPS GitHub URL. The ref can be a full commit SHA, branch or tag. Use `refs/heads/<name>` or `refs/tags/<name>` to disambiguate names. Omit `--path` if the pack directories are at the repository root.

Atlas resolves the ref when you register the source and writes the exact commit to `atlas.json`. It verifies cached content against the pin and lock. When the cache is cold, run an online `atlas sync` before using offline sync or doctor. A private source needs valid credentials for that fetch. A source for personal guidance uses the same commands with `--scope user`.
