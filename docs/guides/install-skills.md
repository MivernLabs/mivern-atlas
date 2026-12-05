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

## Refresh selected skills

List your selections and preview a refresh by the name from `SKILL.md`.

```sh
atlas skill list
atlas skill update review-checklist --dry-run
atlas skill update review-checklist
```

Omit the names to refresh all selected skills in the scope. If you also omit the ref, Atlas skips direct GitHub skills. Atlas reads local folders again and checks the recorded pack sources for their latest versions. If you need a newer GitHub catalog snapshot, run [`atlas source update`](https://docs.mivern.ai/atlas/guides/update-packs#update-a-github-catalog) first. For a direct GitHub skill, pass the new branch, tag or commit with `--ref`. Atlas reads the skill from the repository and directory you selected at install time. If you pass several direct GitHub skills, Atlas uses the same ref for each.

Atlas keeps the selected hosts. For a folder Atlas adopted, the update replaces files inside that folder only while they still match the old pin. Atlas refuses to update edited copies. A new pack version can move a skill to another folder while keeping the same skill name, pack and catalog.

Atlas pins local skill files byte for byte. Run `atlas init` again after you add a local skill source inside the project and before staging it for Git. For personal skills stored in your profile, use `atlas init --scope user`. Commit the resulting `.gitattributes` with the source. If a checkout changes only the line endings of a pinned source, save local edits and follow the attribute and restore instructions Atlas prints.

Commit `atlas.skills.json`, `atlas.skills.lock.json` and `.atlas/.gitignore` from a project install or update. Commit the installed copies under `.agents/skills/`, `.claude/skills/`, `.kiro/skills/` and any other host skill directories Atlas used, alongside `AGENTS.md` and the Claude bridge. In a fresh checkout, `atlas sync` restores missing copies from the skill pins. Personal skills sync independently through `atlas sync --scope user`.

## Remove a skill or change its source

Remove a skill by the `name` in its `SKILL.md`. Preview the change first. Use `--scope user` and the same `--home` override for a personal installation.

```sh
atlas skill remove review-checklist --dry-run
atlas skill remove review-checklist
```

The command removes the skill's selection from `atlas.skills.json`, its entry in `atlas.skills.lock.json` and its local install records. Atlas deletes only skill copies it can prove it created on this machine. It lists the paths it keeps and gives delete commands for eligible folders and links. A copy qualifies when this machine's `.atlas/skill-installs.json` says Atlas created it at that path, the folder is still the one the record names, its marker and files match the pin, no remaining host reads it and it holds no source folder of a selected skill. The command refuses to delete such a copy when it has local edits and makes no change. Back up that copy outside the host's skill directories, delete it, then rerun the command.

Every other copy stays. That covers your own folder that `atlas skill add` adopted, a committed copy in a fresh clone, a copy in a profile you copied without its records, a folder that replaced the one this machine recorded and a copy with no record. A copied marker and a lock that lists the route prove nothing, because Git and file copies carry them. When Atlas can give a delete command, it prints it after the path:

```text
Kept skill copy at /work/app/.agents/skills/review-checklist because this machine has no record that Atlas created it. Removed the .atlas-skill.json file that Atlas added to it.
To delete it, run:
  git rm -r /work/app/.agents/skills/review-checklist
```

Each command stands on its own line with nothing after it, so you can paste the whole line into a shell. A note, such as what Git shows afterwards, takes the next line. Atlas prints `git rm -r <path>` when Git tracks every entry in the folder and each file matches the last commit. It prints `rm -r <path>` on macOS and Linux and `Remove-Item -LiteralPath '<path>' -Recurse -Force` on Windows, which delete the whole folder with its hidden and read-only files, when `git rm` would not delete the whole folder. That is the case when the folder holds no tracked files, holds untracked or ignored files or empty folders, which `git rm` leaves, holds a file with an edit or a staged change, which `git rm` refuses, holds a submodule or a nested repository, whose folder `git rm` keeps, or lies in a sparse checkout or holds a file whose index entry is marked assume-unchanged or skip-worktree, which `git rm` skips or misses. When a link stands at the copy's path and no selected skill's recorded route depends on that link, Atlas prints a command that deletes only the link, `rm <path>` or `(Get-Item -LiteralPath '<path>' -Force).Delete()`. Windows PowerShell 5.1 can follow a link inside a folder that `Remove-Item -Recurse` deletes and delete the files the link points to. For a folder that Git tracks whole, Atlas prints `git rm -r` without searching for links, no matter how many entries the folder holds. Git deletes a tracked link and not the files it points to. On Windows, Atlas searches any other folder for links before it chooses a command. If a folder holds links, Atlas prints one `(Get-Item -LiteralPath '<link>' -Force).Delete()` command per link, with each link's path, and no folder command. Run those commands first. Then delete the folder. Atlas prints no command if a folder has too many entries to check or holds a folder inside it that Atlas cannot read. `git rm` and `Remove-Item` cannot delete the folder they run in, so a command that Atlas prints from inside the folder first changes to a folder outside it on the same line, such as `cd /work/app && git rm -r /work/app/.agents/skills/review-checklist`. For a folder with tracked files, the note says that Git then shows them as deleted, ready to commit, or that Git does not show files marked assume-unchanged or skip-worktree as deleted. The printed path is quoted for the shell, and brackets in it are read literally. A path with a control character, such as a carriage return, takes the form `"$(printf '...')"`, with the character written as an escape such as `\r`, so any POSIX shell reads it, including dash, the `sh` of Debian and Ubuntu. A path that ends in a line break gets no command, because the shell would drop the line break, so delete it with your file manager. From a repository nested inside the work tree, the command names the work tree with `git -C`. It removes the marker of a kept copy only when the marker's bytes are the ones Atlas writes, and otherwise leaves it and says so. It keeps the skill's source folder, or a folder that contains it, without a delete command. It keeps a copy that holds another selected skill's source, or a folder or link that a selected skill's recorded route passes through, without a delete command and tells you to leave it in place. It finds those folders from the lock and from `atlas.skills.json`. If the other skill has no matching pin, Atlas keeps any copy that may hold its source and prints no delete command. Leave that copy in place and follow the steps to restore the pin. Sync's retirement after a host change keeps such a copy the same way. Doctor warns about a kept copy that still has its marker in a folder the skill is no longer selected for.

At a copy path, a file or other entry that is neither a folder nor a link gets no delete command. When Atlas stops on that entry, move it aside and follow the retry step in the message.

On Windows, run a delete command from a PowerShell window that started outside the folder. If you opened the window inside the folder, for example with "Open in Terminal", PowerShell deletes the folder's contents but cannot remove the folder itself. That window keeps its starting folder open. The `Set-Location` step that Atlas prints does not release the folder. Close that window. Then delete the empty folder.

Atlas ignores generated Python bytecode for scripts that the pinned skill ships. This covers tagged `.pyc` files in `__pycache__`, legacy `.pyc` files beside their scripts and empty `__pycache__` folders beside those scripts. Atlas still checks shipped bytecode, stray files and links. Atlas matches generated caches by path alone, so an update or removal deletes a standalone regular file at a matching path, such as `scripts/__pycache__/helper.cpython-314.pyc` beside a shipped `scripts/helper.py`. Keep your own files out of `__pycache__`.

If the skill's lock entry is missing or stale, the command still removes the selection and the lock entry. It keeps every copy, because it cannot verify which ones Atlas created, and names each kept path. From a copy Atlas adopted it removes the marker, so a later `atlas skill add` adopts the folder again.

Pass `--host` to remove only some hosts. Atlas keeps the selection for the other hosts and deletes only the copies that no remaining host reads. It reads the remaining hosts' folders again right before it deletes a copy. It compares physical locations, so a host skill folder that links to another host's folder keeps the shared copy and its marker. When a remaining host reads the copy but sync installs that host's copy in another folder, the output says so. For example, OpenCode reads both `.claude/skills` and `.agents/skills`. After `atlas skill remove <name> --host claude`, the output says that OpenCode reads the `.claude/skills` copy until `atlas sync` moves the copy to `.agents/skills`. A personal selection that followed the profile's hosts then records the remaining hosts explicitly.

To change a skill's source, remove the skill, then run `atlas skill add` with the new source. If the removal is interrupted, the next `atlas sync`, `atlas skill add` or `atlas skill remove` in that scope finishes it from its records in `.atlas/skill-removals/`. For a copy it has not moved yet, recovery repeats the checks of a fresh removal. It keeps a copy that now contains the skill's source folder, that sync installs for a host still selected for the skill, or that you changed after the interruption. Once it moved the copy into its staging folder, it deletes the staged files and leaves whatever now sits at the copy's path. A rerun of `atlas skill remove` that finishes the removal itself reports that the removal is complete. A name with no selection, lock entry or removal record prints `Skill <name> is not selected in this project. Nothing to remove.`, or `in your personal profile` with `--scope user`, and exits with 0. That covers a typo and a removal that sync already finished. Such a command changes nothing, also for other skills' interrupted work.
