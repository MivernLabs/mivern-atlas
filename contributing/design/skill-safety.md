# Skill copy safety

Atlas copies skills into folders that hosts read, and those folders often hold the user's own work. This note records what Atlas promises about those folders and the rules the code follows to keep that promise.

## Protection boundary

Atlas must protect user content in these cases:

- A crash or kill at any point of a command, followed by a plain rerun of any Atlas command in that scope.
- Anything the user does between two commands: editing, adding or deleting skill files, linking host folders, changing hosts, cloning, copying profiles and downgrading to Atlas 0.2.0.
- Case-insensitive disks.
- Unusual characters in paths.

These cases are out of scope, and Atlas adds no code for them:

- Changes made while an Atlas command is still running.
- Edits inside Atlas's own staging folders (`.atlas-staging-*`) and journal folders (`.atlas/skill-transactions/`, `.atlas/skill-removals/`).
- State left by unreleased test builds.

When recovery cannot tell a user's change from its own unfinished work, it stops with a message that names the file and the next step. It never undoes a change silently.

## Rules

- Atlas deletes a skill copy only with local proof. This machine's `.atlas/skill-installs.json` must say that Atlas created the copy at that path, the folder's identity must equal the recorded one, its files and its marker bytes must match the pin, no host still selected for the skill may read it, and it must not be or contain the skill's source folder. A marker or a lock entry proves nothing, because commits and copies carry them.
- Atlas compares marker files by their raw bytes. A decoded comparison accepts an invalid byte that decodes like the source path.
- Every deletion of a copy goes through a removal journal: `atlas skill remove`, `--host` removal and sync's host retirement. Recovery repeats the checks of a fresh removal and reads the remaining hosts' folders again right before it deletes anything. A copy whose deletion started is finished, unless a remaining host now reads its folder. Then recovery stops.
- An in-place update of an adopted copy checks, before it moves any file, that the new version keeps each entry's kind and renames nothing to a name the disk folds into an old one. These checks run before the journal records the publication, so their messages reach the user. Recovery stops when a file of the update was deleted after the interruption, discards only staged files when the user moved the copy aside, and resumes an interrupted cleanup by reading the marker, which the update moves last.
- When recovery drops a journal that never recorded its staging folder, it removes that folder with `rmdir` only. `rmdir` fails on a folder that holds anything, so this cannot lose data. A folder that holds anything stays, with the command that deletes it.
- An install record keeps the folder's identity when the user edits a copy's marker. Atlas reports the edit and neither updates nor removes the copy.
- `atlas skill remove` with an unknown name changes nothing and does not recover other skills' journals.
- Delete commands that Atlas prints must delete the whole folder. `git rm -r` leaves untracked and ignored files and empty folders, so Atlas prints it only when Git tracks every entry.
