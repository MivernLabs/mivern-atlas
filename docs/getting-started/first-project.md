---
title: Set up your first project
description: Initialize a project, pin a pack and check the guidance Atlas writes.
---

Start in the root of a project where agents should share instructions. If you want to follow the tutorial without changing an existing repository, create and open an empty folder first.

```sh
atlas init
atlas add typescript@1.1.0
atlas doctor
```

Atlas selects `core` when it creates the project manifest. The second command adds TypeScript rules at version 1.1.0. Use a pack from the [catalog](https://docs.mivern.ai/atlas/packs) that matches your own project's stack.

Open `AGENTS.md`. The managed section contains the scaffold from `.atlas/rules/project.md`, then the rules from `core` and `typescript`. Atlas creates `CLAUDE.md` with an `@AGENTS.md` import if no supported Claude instruction file exists. Doctor reports if an existing Claude file needs that import.

Add a project-specific instruction to `.atlas/rules/project.md`. For example, name the test command contributors should run. Then render the rule and verify the result.

```sh
atlas sync
atlas doctor
```

Doctor should report that the lock matches the selected packs and that the generated guidance matches the rules and pins. Commit `atlas.json`, `atlas.lock.json`, `AGENTS.md`, `CLAUDE.md` or your existing Claude bridge, and your authored rules. Commit `.atlas/.gitignore` when Atlas generates it. Other contributors can clone the repository and run `atlas sync` from its root.

If your chosen pack also ships skills, [install them separately](https://docs.mivern.ai/atlas/guides/install-skills). Commit their manifest, lock and installed copies in `.agents/skills/`, `.claude/skills/`, `.kiro/skills/` and any other host skill directories Atlas used.
