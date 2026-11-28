---
title: Recover after an interrupted sync
description: Restore verified guidance and skills after an interrupted Atlas operation.
---

First check which scope the interrupted command used. Run project recovery from the project root. For a personal profile, add `--scope user` and pass the same `--home` as before if you selected one.

1. Wait for any active Atlas writer to finish.
2. Run `atlas doctor` to identify the affected files. If an interrupted process left an empty `.atlas/.write-lock` or `.atlas/.skill-write-lock` directory, confirm that no Atlas process is writing before removing the empty directory.
3. Run `atlas sync` to reconcile the lock, guidance and skill copies with saved selections. Use an online sync if Atlas reports a missing GitHub cache.
4. Run doctor again and inspect the changes before committing shared files.

## An edited managed section

When Atlas reports `The Atlas section in <file> was edited.`, back up the file and save the intended edits under the authored rules directory that the message names. Put each edit where the rules render it in the section. Then run `atlas sync`. Sync accepts the edited section when its text equals the section the rules now render, and rewrites only its checksum. If an edit cannot be reproduced from the rules, such as a change to pack text, delete the complete block from `<!-- atlas:begin ... -->` through `<!-- atlas:end -->` and leave authored text outside the markers in place. Run `atlas sync` to rebuild the block. You can also restore the intact block from version control or a backup before syncing.

## An edited skill copy

When sync reports `"<path>" has local edits. Back it up before reinstalling.`, back up the entire installed directory to a location outside the host's skill directories. Delete the installed copy at the reported path. Run `atlas sync` to restore it from the saved lock. Run `atlas sync --dry-run` and `atlas doctor` again.

## Interrupted skill publication or removal

Atlas can recover verified skill backups using `.atlas/skill-transactions/` records. An interrupted `atlas skill remove` leaves a record for each copy it journaled. The next sync, skill add or skill remove in that scope finishes the removal when the copy still matches its record. Before it deletes a whole copy, recovery repeats the checks a fresh removal makes. It keeps the copy when the skill's source folder now lies inside it, when its marker says Atlas adopted it, or when it no longer matches the pin the record names, and it removes only the marker Atlas added when the marker matches. If the removal stopped before it saved the skill state, the skill stays selected and sync installs the copy again. Rerun the removal. A rerun after the state was saved finishes the copies and reports the removal as done.

A removal saves the selection before the lock. If it stopped between the two writes, sync finishes the copy removals and doctor warns that the skill has a lock entry but no selection. Run `atlas skill remove <name>` to clear the entry. If a removal or an install stopped after it created a staging folder but before it recorded that folder, the next sync, skill add or skill remove discards the record and leaves the copy and the skill state as they were. It leaves the folder at the staging path too, because without a recorded identity Atlas cannot show that it created that folder. Doctor lists it as a staging directory that needs review. Delete it once you confirm it is empty and no Atlas process is running.

A crash while Atlas replaces a file, such as `atlas.skills.json`, can leave a `.atlas-write-*` folder with a file named `new` next to that file. Atlas does not delete it for the same reason. Confirm that no Atlas process is running, then delete the folder.

If `atlas skill add` stopped after it marked an adopted copy but before it saved the selection, sync verifies the adoption but cannot save the selection, and `atlas skill remove` refuses to run. Rerun `atlas skill add` with the same source and hosts, then rerun the removal. If sync reports that a recorded transaction or staging directory needs manual review, preserve the record and staged or backed-up files while you compare them with the recorded destination. Doctor also reports orphan staging directories. A retry can recover a verified transaction but cannot infer ownership for an orphan.

See [troubleshooting](https://docs.mivern.ai/atlas/troubleshooting) for the symptoms doctor reports.
