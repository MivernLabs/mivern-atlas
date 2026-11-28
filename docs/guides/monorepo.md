---
title: Set up a monorepo
description: Keep shared rules at the root and select different guidance for existing subdirectories.
---

Initialize Atlas at the monorepo root. If you want to try this in an empty project, create the example directories first.

```sh
mkdir -p control-plane apps/web
atlas init
atlas add rails --path control-plane
atlas add react --path apps/web
atlas scope list
atlas doctor
```

Atlas records each selection under `scopes` in `atlas.json` and writes an independent pin into the lock. It creates `AGENTS.md` at each scoped directory. Atlas creates a scoped Claude bridge only if no supported Claude instruction file exists there. For an existing scoped `CLAUDE.md`, add `@AGENTS.md`. For an existing scoped `.claude/CLAUDE.md`, add `@../AGENTS.md`. The root `AGENTS.md` links the scopes by path.

Add folder-specific instructions to `.atlas/scopes/apps/web/review.md`. Keep shared instructions under `.atlas/rules/`. Run `atlas sync` from the root to refresh every scope.

Use a normalized path to an existing directory inside the project. Paths are relative to the project root, with no leading or trailing slash, dot components or symlink components. Atlas reserves `.atlas`, `.agents`, `.claude`, `.git`, `node_modules` and host skill paths. Use one spelling and case per scope. Put a pack at the root if it applies everywhere. Doctor warns if a child repeats a pack selected at the root or an ancestor.

When the web scope is no longer needed, remove it from the root.

```sh
atlas scope remove apps/web
atlas scope list
```

Atlas preserves authored text and rule files. It deletes an Atlas-created guidance file that it recorded creating. It changes `AGENTS.md` only when its Atlas section was rendered for the scope being removed, so a file copied from another scope stays and the output says why. In a checkout with no records for the scope, such as a fresh clone, it deletes `AGENTS.md` when it holds only the verified Atlas section for that scope. It deletes the Claude bridge only when the `AGENTS.md` next to it goes in the same command or is already absent. Then it deletes a bridge it recorded creating, or without records a bridge that holds only the generated import. While `AGENTS.md` stays, the bridge stays so Claude keeps reading it. When `AGENTS.md` also holds authored text, Atlas removes its section, keeps the file and says so. A file that the checkout has records for but did not create stays. Doctor fails when an `AGENTS.md` still holds the section of a scope that `atlas.json` no longer selects. Run `atlas scope remove <path>` to remove that leftover output too. Review the resulting diff before committing.
