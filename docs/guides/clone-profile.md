---
title: Restore a profile on another machine
description: Store a personal profile in Git and restore its guidance and skills in a new home.
---

Keep your profile repository at `~/.atlas`. Atlas keeps caches, write locks, local install receipts and recovery records out of Git. Host outputs sit outside the profile repository.

Create an empty private Git repository. Set `profile_repo` to its clone URL. From the machine with your initialized profile, run:

```sh
cd ~/.atlas
git init
git add .gitignore atlas.json atlas.lock.json rules/
git status --short
```

Review the staged files before committing. Include `atlas.skills.json` and `atlas.skills.lock.json` when present. Include local catalogs and skill sources stored inside the profile so they resolve at the same relative paths. Keep credentials out of the repository. Stage those additional files by path. After reviewing the staged files, commit and push.

```sh
git commit -m "Add Atlas profile"
git remote add origin "$profile_repo"
git push -u origin HEAD
```

On another machine, set `profile_repo` to the same URL. Run these commands from your home directory with Atlas installed and no conflicting `~/.atlas` directory.

```sh
git clone "$profile_repo" "$HOME/.atlas"
atlas sync --scope user
atlas doctor --scope user
```

A Git clone has no `skill-installs.json`, because the profile's `.gitignore` keeps it local. On the new machine, personal sync installs a skill added with explicit `--host` options only for hosts the profile pins or Atlas detects there. A copy of `~/.atlas` made with `cp`, `rsync` or a backup restore instead includes `skill-installs.json` and behaves like the original machine. Sync restores copies for every host that machine installed, and `atlas skill remove` follows its adoption records.

Supply any credentials needed by private GitHub sources before syncing. A profile with explicit `hosts` keeps that list. A profile without it detects hosts on the new machine. For a test restore, clone into `.atlas` inside a temporary home and pass `--home <dir>` to both Atlas commands.
