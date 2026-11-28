---
title: Recover after an interrupted sync
description: Restore verified guidance and skills after an interrupted Atlas operation.
---

First check which scope the interrupted command used. Run project recovery from the project root. For a personal profile, add `--scope user` and pass the same `--home` as before if you selected one.

1. Wait for any active Atlas writer to finish.
2. Run `atlas doctor` to identify the affected files. If an interrupted process left an empty `.atlas/.write-lock` or `.atlas/.skill-write-lock` directory, confirm that no Atlas process is writing before removing the empty directory.
3. Run `atlas sync` to reconcile the lock, guidance and skill copies with saved selections. Use an online sync if Atlas reports a missing GitHub cache.
4. Run doctor again and inspect the changes before committing shared files.

If Atlas reports an edited managed section, save your edits in an authored rule file. Restore the intact section from version control or a backup, preserving the file's authored text. Run sync again.

Atlas can recover verified skill backups using `.atlas/skill-transactions/` records. If sync reports that a recorded transaction or staging directory needs manual review, preserve the record and staged or backed-up files while you compare them with the recorded destination. Doctor also reports orphan staging directories. A retry can recover a verified transaction but cannot infer ownership for an orphan.

See [troubleshooting](https://docs.mivern.ai/troubleshooting) for the symptoms doctor reports.
