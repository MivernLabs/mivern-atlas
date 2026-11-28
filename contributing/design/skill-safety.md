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

- Atlas deletes a skill copy only with local proof. This machine's `.atlas/skill-installs.json`, or a publication journal in this machine's `.atlas/skill-transactions/`, must say that Atlas created the copy at that path, the folder's identity must equal the recorded one, its files and its marker bytes must match the pin, no host still selected for the skill may take its copy from that folder, and it must not be or contain the skill's source folder. A marker or a lock entry proves nothing, because commits and copies carry them. A publication journal is proof because Atlas writes it on this machine before it publishes, and journals stay out of Git.
- Atlas compares marker files by their raw bytes. A decoded comparison accepts an invalid byte that decodes like the source path.
- Every deletion of a copy goes through a removal journal: `atlas skill remove`, `--host` removal and sync's host retirement. For a copy it has not moved yet, recovery repeats the checks of a fresh removal and reads the remaining hosts' folders again right before it deletes anything. It keeps a copy the user changed after the interruption, with the command that deletes it, and drops the journal and the empty staging folder.
- Once a removal moved the copy into its staging folder, recovery deletes the staged files that still match the journal, whatever happened between commands, and leaves whatever now sits at the copy's path. A journal whose staging folder is gone is dropped and leaves that path alone. Staged files that do not match stay for manual review.
- The hosts that keep a copy are the folders sync installs the skill into for its hosts on this machine, in a fresh retirement and in recovery alike. A host can read more folders. OpenCode reads `.claude/skills`, but sync moves its copy to `.agents/skills` once Claude goes, so neither path keeps the `.claude/skills` copy for it.
- An in-place update of an adopted copy checks, before it moves any file, that the new version keeps each entry's kind and renames nothing to a name the disk folds into an old one. These checks run before the journal records the publication, so their messages reach the user. Before it deletes each entry the new version drops, the update records that entry's place in its deletion order in the journal. Recovery stops when a file of the update was deleted after the interruption, including a dropped entry later in that order than the recorded one, and when the user edited or added a file, with a message that names it. It discards only staged files when the user moved the copy aside, and resumes an interrupted cleanup by reading the marker, which the update moves last.
- When recovery drops a journal that never recorded its staging folder, it removes that folder with `rmdir` only. `rmdir` fails on a folder that holds anything, so this cannot lose data. A folder that holds anything stays, with the command that deletes it.
- An install record keeps the folder's identity when the user edits a copy's marker. Atlas reports the edit and neither updates nor removes the copy.
- `atlas skill remove` with an unknown name changes nothing and does not read other skills' journals, so a journal that recovery refuses cannot make it fail.
- Each write lock folder holds `owner.json` with the pid, the host name and the start time of the process that took it. Atlas builds the folder with that file under an ignored `.atlas-write-lock-*` name and moves it to the lock path with a rename that refuses an existing folder. To release it, Atlas moves the folder aside before it deletes the owner file. So a crash never leaves a lock without an owner.
- A command takes over a lock of this machine whose process no longer runs, which `process.kill(pid, 0)` reports as `ESRCH`. It first creates the next numbered claim file in the lock folder with an exclusive create, and only when every earlier claim belongs to a stopped process. It then checks that the folder still holds the stale owner and no newer claim, moves the folder aside and checks that the moved folder holds its claim. A command that loses the claim treats the lock as held, so two commands never hold the lock at once. A claim file without a readable owner counts as abandoned once it is a minute old, because only a crash between creating and writing it leaves one. A lock of a running process, including one that reports `EPERM`, of another machine or without an owner file, such as a lock of Atlas 0.2.0, still blocks. Atlas does not compare start times, so a reused pid keeps the lock held.
- A command that takes a lock removes the `.atlas-write-lock-*` folders that crashed commands left: empty ones, and ones that hold only owner and claim files of stopped processes.
- Delete commands that Atlas prints must delete the whole folder and nothing outside it. `git rm -r` leaves untracked and ignored files and empty folders, keeps the folder of a submodule and refuses a file with an edit or a staged change. So Atlas prints it only when Git tracks every entry, each file matches the last commit and the folder holds no submodule or nested repository. Atlas prints `git -C <work tree>` unless the current folder's own repository is that work tree, so the command also works from a repository nested inside it. The `git -C` path keeps a trailing space and a carriage return, and a path with a control character takes `$'...'` quoting. `Remove-Item` takes `-Force` for hidden and read-only files. The printed path is physical, so the folder is never a link. When the path itself is a link, Atlas prints a command that deletes only the link: `rm <path>` on POSIX and `(Get-Item -LiteralPath '<path>').Delete()` on Windows. Windows PowerShell 5.1 can follow a link inside the folder, so on Windows Atlas names such a link and says to delete it first. When the folder holds too many entries to search, the note says so and still asks the user to delete links first.
