---
title: Install and refresh skills
description: Install a skill from a pack, a local directory or a GitHub repository and share its pin.
---

From the project root, choose a skill from the [pack catalog](https://docs.mivern.ai/packs). Preview the copy routes, then install it for Codex and Claude Code.

```sh
atlas skill add react@1.0.0 --host codex --host claude --dry-run
atlas skill add react@1.0.0 --host codex --host claude
atlas doctor
```

Repeat `--host` to select specific host IDs or use `--host all`. Project scope defaults to all supported hosts. For a pack with multiple skills, pass `--name <skill-folder>`. The same command accepts a sourced pack such as `team/review@1.0.0`. When you omit the version, Atlas uses the root pack pin from the applicable manifest if present. Otherwise it resolves the latest version.

To install a local skill directly, pass the folder containing `SKILL.md`. For example, use the skill created in the [pack authoring guide](https://docs.mivern.ai/guides/write-a-pack) in a separate project without that skill selection.

```sh
atlas skill add ./team-packs/review/skills/review-checklist --host codex
```

To install directly from GitHub, pass the HTTPS repository URL, a ref and the path to the skill directory. The example uses the private Atlas repository. Substitute a source you can read and follow the [GitHub authentication steps](https://docs.mivern.ai/guides/github-sources) if needed.

```sh
atlas skill add https://github.com/MivernLabs/mivern-atlas --ref v0.2.0 --path packs/rails/skills/active-storage-uploads --host codex
```

For a personal installation, add `--scope user`. Without explicit hosts, Atlas uses the personal profile's host array or detects hosts from the selected home and `PATH`. Use `--home <dir>` for an isolated profile. Explicit hosts may add destinations to an existing selection. Check the selected host's skill list in a fresh session.

Repeat `atlas skill add` from the same source to refresh an Atlas-managed copy. For a bundled or catalog skill, specify the new pack version. For a direct GitHub skill, specify the new ref. For a local directory, keep the source path and rerun after changing its files.

Commit `atlas.skills.json`, `atlas.skills.lock.json` and `.atlas/.gitignore` from a project install. In a fresh checkout, `atlas sync` restores the pinned skills with the guidance. Personal skills sync independently through `atlas sync --scope user`. Preserve old pack versions and GitHub revisions so pins still resolve.
