---
title: Install and refresh skills
description: Install a skill from a pack, a local directory or a GitHub repository and share its pin.
---

From the project root, choose a skill from the [pack catalog](https://docs.mivern.ai/atlas/packs). Preview the destination and install it for Codex.

```sh
atlas skill add react@1.0.0 --host codex --dry-run
atlas skill add react@1.0.0 --host codex
atlas doctor
```

Repeat `--host` to select several host IDs or use `--host all`. Project scope defaults to all supported hosts. When a pack contains multiple skills, pass `--name <skill-folder>` to select one by folder name. `--name` applies only to packs. For a local directory or GitHub URL, point the source at the skill folder.

You can pass a sourced pack such as `team/review@1.0.0`. Without an explicit version, Atlas reads the root pin in the project manifest for project installs. A personal install with `--scope user` reads the profile's pin for a bundled pack, wherever you run it. For a personal catalog alias registered in the profile, Atlas reads that profile's pin. For an alias registered only in the current project, it reads that project's pin. If there is no applicable pin, Atlas selects the latest available version. Specify `@version` whenever the version matters.

For a local skill, start a relative path with `./` and point it at the folder containing `SKILL.md`. Run this example in a project with the folder from the [pack authoring guide](https://docs.mivern.ai/atlas/guides/write-a-pack) and no selection for that skill.

```sh
atlas skill add ./team-packs/review/skills/review-checklist --host codex
```

For a direct GitHub skill, pass the HTTPS repository URL with both `--ref` and `--path`. The example uses the tag that matches your installed Atlas release. The Atlas repository is private. Substitute an accessible repository and ref, or follow the [GitHub authentication steps](https://docs.mivern.ai/atlas/guides/github-sources).

```sh
atlas_ref="v$(atlas --version)"
atlas skill add https://github.com/MivernLabs/mivern-atlas --ref "$atlas_ref" --path packs/rails/skills/active-storage-uploads --host codex
```

For a personal installation, add `--scope user`. With no `--host` option, Atlas uses the profile's `hosts` array when present and otherwise detects hosts from the selected home and `PATH`. When you install with explicit `--host` options, personal sync restores those copies on the machine that installed them, using its local install records. On another machine that shares the profile, sync installs an explicit host only when the profile's `hosts` array pins it or, when the field is absent, Atlas detects it. Use `--home <dir>` for an isolated profile.

Repeat `atlas skill add` with the same source to refresh an Atlas-managed copy. For a bundled or catalog skill, specify the new pack version. A new pack version can move the skill to another folder. Atlas treats that as an update while the skill name, pack and catalog stay the same. For a direct GitHub skill, specify the new ref. For a local directory, keep the source path and rerun the command after changing its files.

Commit `atlas.skills.json`, `atlas.skills.lock.json` and `.atlas/.gitignore` from a project install. Commit the installed copies under `.agents/skills/`, `.claude/skills/`, `.kiro/skills/` and any other host skill directories Atlas used, alongside `AGENTS.md` and the Claude bridge. In a fresh checkout, `atlas sync` restores missing copies from the skill pins. Personal skills sync independently through `atlas sync --scope user`.

## Remove a skill or change its source

`skill add` is the only skill subcommand. Remove the old install by hand before adding the same skill name from a different source.

1. Back up the installed copies and configuration. Identify the skill by the `name` in its `SKILL.md`. Find its copies in the lock's `paths` list if present, the local install receipt and the applicable [host directories](https://docs.mivern.ai/atlas/reference/hosts).
2. Remove that name's entry under `skills` in both `atlas.skills.json` and `atlas.skills.lock.json`. These files are at the project root for project skills and in `~/.atlas/` for personal skills. Keep both `skills` objects, even when empty.
3. Remove the same name's entry under `skills` in the local `.atlas/skill-installs.json` if it exists. For a personal install this is `~/.atlas/skill-installs.json`. Leave the other entries and the cache in place.
4. Delete each installed copy for the old selection, including its `.atlas-skill.json` marker if it has one. Keep the original source files.
5. Run `atlas sync` and `atlas doctor`. Use `--scope user` and the same `--home` override for a personal installation. If changing sources, run `atlas skill add` with the new source after the checks pass.
