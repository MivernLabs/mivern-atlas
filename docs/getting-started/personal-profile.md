---
title: Create a personal profile
description: Write rules that follow you across projects and choose the hosts that receive them.
---

Use a personal profile for preferences you want across projects, such as how you want agents to report test results. Atlas stores the profile in `~/.atlas/` and writes guidance in the selected hosts' user directories.

```sh
atlas hosts --scope user
atlas init --scope user
```

Open `~/.atlas/rules/personal.md` and add a preference. The profile starts with no packs. Add `docs-writing` if you want its rules when working on documentation.

```sh
atlas add docs-writing --scope user
atlas sync --scope user --dry-run
atlas sync --scope user
atlas doctor --scope user
```

When you omit `hosts` from `~/.atlas/atlas.json`, Atlas detects hosts on each sync. To choose targets yourself, add a `hosts` field at the top level. For example, `"hosts": ["codex", "claude"]` selects Codex and Claude Code. See the [host matrix](https://docs.mivern.ai/reference/hosts) for the files Atlas writes. Open a fresh session in a selected host to check the guidance.

To try a profile in isolation, create a test home directory. Pass its path as `--home` on every user command.

```sh
mkdir -p ./atlas-test-home/.codex
atlas init --scope user --home ./atlas-test-home
atlas doctor --scope user --home ./atlas-test-home
```

You can [keep the profile in Git](https://docs.mivern.ai/guides/clone-profile) to restore it on another machine.
