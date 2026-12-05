---
title: Create a personal profile
description: Write rules that follow you across projects and choose the hosts that receive them.
---

Atlas stores the profile in `~/.atlas/`. Run `atlas hosts --scope user` to see which hosts Atlas detects. When the profile has no `hosts` field, `init --scope user` immediately writes guidance to every detected host with a supported user instruction file. For Codex, it can also set a missing `project_doc_max_bytes` in `~/.codex/config.toml`.

To limit those first writes, create `~/.atlas/atlas.json` before running init. For example, this manifest selects only Codex:

```json
{ "schema": 2, "packs": {}, "hosts": ["codex"] }
```

See the [host matrix](https://docs.mivern.ai/atlas/reference/hosts) for IDs and destinations. Use an empty `hosts` array to set up a profile without writing to any host. When the field is absent, Atlas detects hosts again at each sync.

```sh
atlas init --scope user
atlas add docs-writing --scope user
```

The profile starts with no packs unless you already selected some. The second command adds the docs-writing pack and syncs the profile immediately.

Open `~/.atlas/rules/personal.md` and add a preference. Preview the resulting change, then render it.

```sh
atlas sync --scope user --dry-run
atlas sync --scope user
atlas explain --scope user
atlas doctor --scope user
```

Open a fresh session in a selected host to check the guidance. To try the setup in isolation, create a test home and pass `--home` on every user command.

```sh
mkdir -p ./atlas-test-home/.codex
atlas init --scope user --home ./atlas-test-home
atlas doctor --scope user --home ./atlas-test-home
```

You can [keep the profile in Git](https://docs.mivern.ai/atlas/guides/clone-profile) to restore it on another machine.
