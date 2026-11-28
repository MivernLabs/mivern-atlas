---
title: Recover after an interrupted sync
description: Restore verified guidance and skills after an interrupted Atlas operation.
---

First check which scope the interrupted command used. Run project recovery from the project root. For a personal profile, add `--scope user` and pass the same `--home` as before if you selected one.

1. Wait for any active Atlas writer to finish.
2. Run `atlas doctor` to identify the affected files. An interrupted process can leave `.atlas/.write-lock` or `.atlas/.skill-write-lock`. Each lock records the process that took it and the machine it ran on, and the next Atlas command takes over a lock whose process no longer runs on this machine. Atlas tells machines apart by a machine identity, not by the host name, so a Mac that moves from `Mac.lan` to `Mac.local` still takes over its own lock. Doctor reports a lock that the next command takes over as a warning. A lock that another machine took, one without that record, such as a lock from Atlas 0.2.0, and a lock folder that holds a file Atlas did not write still block, and doctor reports them as failures. Confirm that no Atlas process is writing before you remove such a lock.
3. Run `atlas sync` to reconcile the lock, guidance and skill copies with saved selections. Use an online sync if Atlas reports a missing GitHub cache.
4. Run doctor again and inspect the changes before committing shared files.

## What recovery protects

Atlas protects your files in these cases:

- A crash or kill at any point of an Atlas command, followed by a plain rerun.
- Anything you do between two commands, such as editing, adding or deleting skill files, linking host folders, changing hosts, cloning a project, copying a profile or running Atlas 0.2.0.
- Disks that ignore case, such as the default macOS and Windows disks.
- Unusual characters in paths, such as spaces, quotes and brackets.

When recovery cannot tell whether a change was yours, it stops and says what to do. It does not undo the change.

These cases are outside that promise:

- Changes made while an Atlas command is still running.
- Edits inside Atlas's own `.atlas-staging-*` folders and journal folders.
- State left by unreleased test builds of Atlas.

## An edited managed section

When Atlas reports `The Atlas section in <file> was edited.`, back up the file and save the intended edits under the authored rules directory that the message names. Put each edit where the rules render it in the section. Then run `atlas sync`. Sync accepts the edited section when its text equals the section the rules now render, and rewrites only its checksum. If an edit cannot be reproduced from the rules, such as a change to pack text, delete the complete block from `<!-- atlas:begin ... -->` through `<!-- atlas:end -->` and leave authored text outside the markers in place. Run `atlas sync` to rebuild the block. You can also restore the intact block from version control or a backup before syncing.

## An edited skill copy

When sync reports `"<path>" has local edits. Back it up before reinstalling.`, back up the entire installed directory to a location outside the host's skill directories. Delete the installed copy at the reported path. Run `atlas sync` to restore it from the saved lock. Run `atlas sync --dry-run` and `atlas doctor` again.

## Interrupted skill publication or removal

Atlas recovers interrupted installs and updates from `.atlas/skill-transactions/` records. If an install stopped while it wrote the staged copy, before it recorded the copy's tree, recovery deletes the staged files and leaves the destination as it was. If an update of an adopted copy stopped after it moved some files into the folder, recovery moves the rest and keeps the folder. If you deleted a file of that update after the interruption, recovery stops instead of putting the file back, and says which file. That includes a file the new version drops that the update had not deleted yet, because sync would then return the copy to the locked version with that file. If you edited or added a file, recovery stops with a message that names it, such as `<path> changed after an interrupted in-place update of the skill copy at <copy>`. Move the copy aside to keep it as it is, then rerun the command. Recovery then deletes only the staged files, and sync installs the skill again. A cleanup of staged files that stopped partway finishes on the next sync.

An interrupted `atlas skill remove` leaves a record in `.atlas/skill-removals/` for each copy it journaled. Atlas 0.2.0 does not read that folder, so a 0.2.0 sync cannot drop the record. The next sync, skill add or skill remove in that scope finishes the removal when the copy still matches its record. Before it deletes a copy it has not moved yet, recovery repeats the checks a fresh removal makes. It keeps the copy when the skill's source folder now lies inside it, when sync installs the skill into that folder for a host the skill is still selected for, also through a linked host folder, or when it no longer matches the pin the record names. It also keeps a copy that is or holds the source folder of another selected skill or of a skill the command loads, such as a folder that `atlas skill add` loads from inside the copy, and prints the command that deletes it. A fresh `atlas skill remove` and sync's retirement keep such a copy the same way. Recovery removes the marker of a kept copy only when no host still selected for the skill reads it. A copy you edited or added a file or a link to after the interruption stays too, with the command that deletes it, and recovery drops the record and the empty staging folder. So does a copy whose path now leads through a link, because Atlas moves a copy only through the path it recorded. Once Atlas moved the copy into its staging folder, the staged files are its own. Recovery deletes them whatever happened between the commands, such as a host selected again, a linked host folder or a copy that Atlas 0.2.0 installed at the old path, and it leaves whatever now sits at that path, also a link to a folder of yours. If you moved the host folder that held the staging folder and put a link in its place, the result depends on where the link leads. A link to the moved folder reaches the staging folder, so recovery deletes the staged files and finishes the removal. A link to any other folder leaves no staging folder at the recorded path, so recovery drops the record and leaves both folders. The staged files then stay in the `.atlas-staging-*` folder inside the folder you moved, and you can delete that folder. Staged files that no longer match the record stay, and recovery stops with the paths to inspect. If the removal stopped before it saved the skill state, the skill is still selected, so recovery keeps the copies. Rerun the removal. A rerun that finishes the removal reports that it is complete and exits with 0.

Sync retires a copy that no selected host uses through the same records, so a retirement that stops partway, for example after a host change, finishes on the next sync.

If you copy a project or a profile while a removal record waits in `.atlas/skill-removals/`, the copy carries the record and a copy of its staging folder. That folder is not the one Atlas created on this machine, so the next sync in the copy drops the record and leaves the skill copy as it is. It removes the copied staging folder when it is empty and otherwise leaves it with the command that deletes it. Doctor names that case before you sync. The original project or profile keeps its record and finishes the removal on its next sync.

One case stays open by decision. If an update of an adopted copy stopped right after it recorded the next file it deletes and before it deleted that file, and you then delete exactly that file, recovery takes the deletion for its own. Sync can then restore the locked version of the copy, which puts that file back. Check the copy after sync if you deleted a file from it after an interrupted update.

`atlas skill remove <name>` with a name that has no selection, lock entry or removal record prints `Skill <name> is not selected in this project. Nothing to remove.` and exits with 0. It does not recover other skills' interrupted work. Run `atlas sync` for that.

A removal saves the selection before the lock. If it stopped between the two writes, sync finishes the copy removals and doctor warns that the skill has a lock entry but no selection. Run `atlas skill remove <name>` to clear the entry. If a removal or an install stopped after it created a staging folder but before it recorded that folder, the next sync, skill add or skill remove discards the record and leaves the copy and the skill state as they were. It removes the folder at the staging path only while the folder is empty, which loses nothing. A folder there that holds anything stays, because without a recorded identity Atlas cannot show that it created that folder. The output names that folder with the command that deletes it. Doctor lists every `.atlas-staging-*` folder in the host skill folders as a warning. Delete one that no record names once you confirm that no Atlas process is running.

A crash while Atlas replaces a file, such as `atlas.skills.json`, can leave a `.atlas-write-*` folder with a file named `new` next to that file. Atlas does not delete it for the same reason. Confirm that no Atlas process is running, then delete the folder.

If `atlas skill add` stopped after it marked an adopted copy but before it saved the selection, sync verifies the adoption but cannot save the selection, and `atlas skill remove` refuses to run. Rerun `atlas skill add` with the same source and hosts, then rerun the removal. If sync reports that a recorded transaction or staging directory needs manual review, preserve the record and staged or backed-up files while you compare them with the recorded destination. A retry can recover a verified transaction but cannot infer ownership for an orphan.

If sync or doctor reports that the `.atlas-skill.json` file of a copy differs from the file Atlas writes, Atlas keeps the copy's install record but neither updates nor removes the copy. Restore the file Atlas wrote, for example from version control, or delete the copy and run `atlas sync` to install it again.

If a copy still holds an Atlas marker after its skill was removed, for example because Atlas 0.2.0 dropped a removal record, doctor warns that the skill is not selected for that folder and gives the command that deletes the copy. Atlas does not delete it, because nothing on this machine shows that Atlas created it. Only this machine's `.atlas/skill-installs.json` or the journal of an install that stopped on this machine shows that. When this machine's install record does show that Atlas created a copy for a skill that is still selected, doctor makes the checks sync's retirement makes. When the copy still matches its pin, doctor says that `atlas sync` moves or removes it and prints no delete command. That happens, for example, after `atlas skill remove <name> --host claude` while OpenCode keeps the skill, until sync moves OpenCode's copy to `.agents/skills`. When you edited the copy, doctor says that sync keeps it because it has local edits and prints the command that deletes it.

Each delete command that Atlas prints stands on its own line, with any note on the next line, so you can paste the whole line into a shell. On Windows, a folder that holds links gets one command per link instead of a command that deletes the folder, because Windows PowerShell 5.1 can follow a link and delete the files it points to. Run those commands, then run `atlas doctor` again for the command that deletes the folder. A folder with too many entries for Atlas to check for links gets no command. Delete its links first, then the folder.

See [troubleshooting](https://docs.mivern.ai/atlas/troubleshooting) for the symptoms doctor reports.
