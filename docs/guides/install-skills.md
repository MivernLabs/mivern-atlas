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

Remove a skill by the `name` in its `SKILL.md`. Preview the change first. Use `--scope user` and the same `--home` override for a personal installation.

```sh
atlas skill remove review-checklist --dry-run
atlas skill remove review-checklist
```

The command removes the skill's selection from `atlas.skills.json`, its entry in `atlas.skills.lock.json` and its local install records. It deletes each installed copy that Atlas created and whose `.atlas-skill.json` marker and files match the pin. A committed copy that a fresh checkout adopted with its marker in place counts as one Atlas created. It leaves a copy whose ownership it cannot verify and says so. It refuses to delete a copy with local edits and makes no change. Back up that copy outside the host's skill directories, delete it, then rerun the command.

Atlas never deletes a folder you made. If `atlas skill add` adopted an existing folder that had no Atlas marker, such as your own `~/.claude/skills/my-notes` or an identical folder you placed by hand, the removal keeps the folder, removes only the marker Atlas added and says so. It does the same for a copy that an older Atlas version adopted, since those versions did not record whether the folder had a marker, and for the folder the skill is read from.

If the skill's lock entry is missing or stale, the command still removes the selection and the lock entry. It keeps every copy, because it cannot verify which ones Atlas created, and names each kept path. Delete those copies yourself if you no longer need them.

Pass `--host` to remove only some hosts. Atlas keeps the selection for the other hosts and deletes only the copies that no remaining host reads. It compares physical locations, so a host skill folder that links to another host's folder keeps the shared copy. A personal selection that followed the profile's hosts then records the remaining hosts explicitly.

To change a skill's source, remove the skill, then run `atlas skill add` with the new source. If the removal is interrupted, the next `atlas sync`, `atlas skill add` or `atlas skill remove` in that scope finishes it from its records in `.atlas/skill-transactions/`.
