---
title: Write your own pack
description: Create a versioned descriptor with instructions and an optional skill, then try it locally.
---

Use a pack when you want to share the same rules or skill with several projects. Work in a project initialized with Atlas. Create this layout in its root.

```text
team-packs/
  review/
    1.0.0.json
    1.0.0.md
    skills/
      review-checklist/
        SKILL.md
```

Save this descriptor as `team-packs/review/1.0.0.json`.

```json
{
  "schema": 1,
  "name": "review",
  "version": "1.0.0",
  "description": "Review checklists and verification steps",
  "resources": [
    { "kind": "instructions", "path": "1.0.0.md" },
    { "kind": "skill", "path": "skills/review-checklist" }
  ]
}
```

The pack name starts with a lowercase letter and uses lowercase letters, digits and hyphens. It must match its folder name. Use an exact stable version in the descriptor and filename. List at least one resource. Use paths relative to the pack folder with forward slashes. Resource paths must be unique even when case is ignored. The descriptor and each resource accept only the fields shown. Instruction paths must end in `.md`. Atlas joins instruction files in descriptor order. Each skill resource names a folder. A pack can contain only skills or only instructions. Skill resources must be regular files or real directories. Atlas rejects symlinks. GitHub sources allow at most 1 MiB per file.

The optional `description` field requires version 0.3.0 of Atlas or later. Write one plain line of up to 120 Unicode code points. Atlas uses it in `atlas packs`. Omit the field in third-party catalogs that must support Atlas 0.2.0. See the [pack descriptor reference](https://docs.mivern.ai/atlas/reference/pack-descriptor) for all fields.

In `1.0.0.md`, write a rule that applies in a specific situation. For example, tell the agent to use the repository's targeted test command before reporting a code change. Keep project-specific decisions in the consuming project's own rule files.

Save this example as `skills/review-checklist/SKILL.md` inside the pack. Use the same name for the resource folder and the skill so readers can select it by name.

```text
---
name: review-checklist
description: Review a change and report which checks exercised the changed behavior.
---

Read the changed files. Run the project's targeted checks and record what passed.
```

Validate the catalog, register it, render the rule, then install the skill for Codex. Run validation again before publishing each version.

```sh
atlas pack validate ./team-packs
atlas source add team ./team-packs
atlas add team/review@1.0.0
atlas skill add team/review@1.0.0 --host codex
atlas doctor
```

Check that the rule appears in `AGENTS.md` and the skill appears in `.agents/skills/review-checklist/`. Commit the pack files and the consuming project's [shared Atlas files](https://docs.mivern.ai/atlas/reference/files).

To publish a change, add a new descriptor and give changed resources new paths so earlier descriptors still read their original content. For example, use `1.1.0.md` for revised instructions. Keep any skill resources required by earlier descriptors available. In a new version of a local catalog, you can move a skill to a new folder, such as `skills-1.1.0/review-checklist`. Sync and `atlas skill add` read the descriptor of the version a copy came from to find its old folder and update an unchanged copy. Keep that earlier descriptor in the catalog. In a GitHub catalog, Atlas does not read earlier descriptors. Keep each skill's folder path the same across versions there. Move the earlier version's files to a new path that only the earlier descriptor names. Keep the version in the descriptor in step with its filename. Consumers can [update their pins](https://docs.mivern.ai/atlas/guides/update-packs) when ready.
