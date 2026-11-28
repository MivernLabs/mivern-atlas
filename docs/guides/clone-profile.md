---
title: Restore a profile on another machine
description: Store a personal profile in Git and restore its guidance and skills in a new home.
---

Keep your profile repository at `~/.atlas`. Commit its `.gitignore`, `atlas.json`, `atlas.lock.json`, `atlas.skills.json`, `atlas.skills.lock.json` and `rules/` when present. Include any local catalog and skill files in the repository so a clone can resolve them at the same relative paths. Atlas keeps caches, write locks, install receipts and recovery records out of Git. Host outputs sit outside the profile repository.

On another machine with Atlas installed, clone the profile repository into `~/.atlas`. Starting with no profile at that path keeps clone from colliding with existing state. Provide any credentials required by private GitHub sources, then sync and check.

```sh
atlas sync --scope user
atlas doctor --scope user
```

For a test restore, clone into `.atlas` inside a temporary home and pass `--home <dir>` to both commands. A profile with explicit `hosts` keeps that list. A profile without it detects hosts on the new machine. Atlas can report old routes that no selected host uses. It leaves those copies alone.
