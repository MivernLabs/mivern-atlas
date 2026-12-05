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
atlas explain apps/web --host codex --host claude
atlas doctor
```

Atlas records each selection under `scopes` in `atlas.json` and writes an independent pin into the lock. It creates `AGENTS.md` at each scoped directory. Atlas creates a scoped Claude bridge only if no supported Claude instruction file exists there. For an existing scoped `CLAUDE.md`, add `@AGENTS.md`. For an existing scoped `.claude/CLAUDE.md`, add `@../AGENTS.md`. The root `AGENTS.md` links the scopes by path.

[`atlas explain`](https://docs.mivern.ai/atlas/reference/cli/explain) finds the scopes that contain a file or directory. It shows the rules and pinned packs for each scope, the guidance files on disk and the host byte budgets.

Add folder-specific instructions to `.atlas/scopes/apps/web/review.md`. Keep shared instructions under `.atlas/rules/`. Run `atlas sync` from the root to refresh every scope.

Use a normalized path to an existing directory inside the project. Paths are relative to the project root, with no leading or trailing slash, dot components or symlink components. Atlas reserves `.atlas`, `.agents`, `.claude`, `.git`, `node_modules` and host skill paths. Use one spelling and case per scope. Put a pack at the root if it applies everywhere. Doctor warns if a child repeats a pack selected at the root or an ancestor.

When the web scope is no longer needed, remove it from the root.

```sh
atlas scope remove apps/web
atlas scope list
```

Atlas preserves authored text and rule files. It deletes an Atlas-created guidance file that it recorded creating. It changes `AGENTS.md` only when its Atlas section was rendered for the scope being removed, so a file copied from another scope stays and the output says why. In a checkout with no records for the scope, such as a fresh clone, it deletes `AGENTS.md` when it holds only the verified Atlas section for that scope. It deletes the Claude bridge only when the `AGENTS.md` next to it goes in the same command or is already absent. Then it deletes a bridge it recorded creating, or without records a bridge that holds only the generated import. While `AGENTS.md` stays, the bridge stays so Claude keeps reading it. When `AGENTS.md` also holds authored text, Atlas removes its section, keeps the file and says so. A file that the checkout has records for but did not create stays. Doctor fails when an `AGENTS.md` still holds the section of a scope that `atlas.json` no longer selects. Run `atlas scope remove <path>` to remove that leftover output too. Review the resulting diff before committing.

## Copy a printed scope path

Atlas prints project scope paths in different forms. Hints for `atlas add`, `atlas remove`, `atlas update` and some rule repairs use `--path apps/web` for a simple path. For a path starting with `-`, they use `--path=-web` so Atlas reads it as the value. These hints use POSIX shell quoting on macOS and Linux and PowerShell quoting on Windows. For example, the path `apps/O'Brien` appears as `--path 'apps/O'\''Brien'` for a POSIX shell and `--path 'apps/O''Brien'` for PowerShell.

A hint for `atlas scope remove` takes the path as a positional argument and puts `--` before a path that starts with `-`, or `'--'` on Windows. For a scope path that contains a character from 0x00 to 0x1F, such as a tab, the `atlas scope remove` hint uses a quoted `$(printf '...')` expression on macOS and Linux. On Windows, Atlas prints no `atlas scope remove` command for such a path and says the path holds a control character. On macOS and Linux, Atlas prints no command for a path that ends in a line break and names the line break.

Look for a full `atlas rules enable <pack> ... <heading>` command when Atlas says a disabled section is missing from the pinned pack or matches several sections. Atlas also prints that command when an update says the disabled entry `may refer to a different section in` or `now matches a section in` the new pin. The full command uses `--path=<scope>` for a project scope. It quotes the pack, path, heading and any `--home=` value for PowerShell on Windows and for POSIX shells on macOS and Linux. On macOS and Linux, it can use a quoted `$(printf '...')` expression for hidden characters. On Windows, if an argument holds a control or hidden character, Atlas prints no command and names the manifest to edit. On macOS and Linux, Atlas prints no command for an argument with a NUL character or a trailing line break, and names the manifest to edit.

When Atlas says a disabled section matches several sections, the message first suggests `atlas rules disable --path apps/web` with `--occurrence`, then gives the full enable command to clear the entry. If Atlas says the disabled entry has no occurrence, the shorter hint reads `Clear it with atlas rules enable --path apps/web without --occurrence, then disable the occurrence you want.` Both short hints use the space form for paths such as `apps/web` and follow the platform's quoting rules.

Read the quotes and escapes as shell syntax for a single path value. If you paste the command into a shell other than the platform default, rewrite the arguments using that shell's quoting rules. If your shell cannot run a printed `printf` expression, enter the actual folder name using that shell's syntax. Keep the equals sign for a path that starts with `-`.
