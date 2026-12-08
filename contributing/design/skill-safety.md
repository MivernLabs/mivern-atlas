# Skill copy safety

Atlas copies skills into folders that hosts read, and those folders often hold the user's own work. This note records what Atlas promises about those folders. Each bullet is a guarantee that a change must keep. The exact messages live in the code, its tests and the [recovery guide](../../docs/guides/recovery.md).

## Protection boundary

Atlas must protect user content in these cases:

- A crash or kill at any point of a command, followed by a plain rerun of any Atlas command in that scope.
- Anything the user does between two commands: editing, adding or deleting skill files, restoring older versions of Atlas files from version control, linking host or skill folders, changing hosts, cloning, copying projects and profiles and downgrading to Atlas 0.2.0.
- Case-insensitive disks.
- Unusual characters in paths.

These cases are out of scope, and Atlas adds no code for them:

- Changes made while an Atlas command is still running.
- Edits inside Atlas's own staging folders (`.atlas-staging-*`), journal folders (`.atlas/skill-transactions/`, `.atlas/skill-removals/`) and write lock folders.
- State left by unreleased test builds.

When recovery cannot tell a user's change from its own unfinished work, it stops with a message that names the file and the next step. It never undoes a change silently.

## Deletion proof

- A generated Python cache is a `.pyc` file with one link that no pin ships, at `<dir>/__pycache__/<name>.<tag>.pyc` or `<dir>/<name>.pyc`, where the pin ships `<dir>/<name>.py` and the tag holds only letters, digits, `_` and `-`, optionally followed by `.opt-` and a number. An unpinned `__pycache__` folder beside such a script counts too when it holds nothing else. A link, any other file, a file whose path matches a pinned file in another letter case and bytecode the pin ships never count.
- Atlas deletes a skill copy only with local proof. The proof is this machine's `.atlas/skill-installs.json` or a publication journal in this machine's `.atlas/skill-transactions/` that says Atlas created the copy at that path. A marker or a lock entry is never proof, because commits and copies carry them.
- Before it deletes a copy, Atlas checks that the folder's identity equals the recorded one and that its files and raw marker bytes match the pin. The only extra entries it accepts are generated Python caches. It records each one in the removal journal before it moves the copy.
- Atlas never deletes or unmarks a copy that a host still selected for the skill reads. It reads those hosts' folders again right before it deletes.
- Atlas never deletes a copy that is or holds the source folder of a skill the scope selects or the command loads. It reads those folders from the pins and the selections, and keeps every copy that may hold a source it cannot place. A copy that is or holds the source folder of a skill the scope selects or the command loads gets no delete command.
- Retirement and removal keep a copy of an earlier pack version whose skill folder moved in a local catalog.
- An identity never follows a link. Two missing identities never match, and an identity of an earlier format matches nothing, so a lost match only keeps copies. When the platform gives no usable identity for an existing entry, the command stops.
- When the user edits a copy's marker, Atlas reports the edit and neither updates nor removes the copy.

## MCP entries

- Atlas removes an MCP entry only with local proof: this machine's `mcp-installs.json` records that Atlas wrote it, and the entry still matches the recorded hash. A manifest or lock entry is never proof.
- Atlas never removes an MCP entry from a file that another selected host still reads.
- To update an entry it owns in `~/.claude.json` or `~/.copilot/mcp-config.json`, Atlas runs the host CLI's remove and then its add, because Claude Code and Copilot CLI refuse to replace an existing entry. If the add fails, the entry is missing from that file until the next sync adds it back. Atlas reports the host failure and exits 1. Atlas replaces owned entries in place everywhere else. For Codex, Gemini CLI, Cline and Devin Desktop, it runs the host CLI's add over the entry. For the other hosts, including Muse Code, Atlas edits the file itself.
- Muse Code and Cline save their whole settings file and keep one copy of a repeated JSON key. Before either CLI writes, Atlas checks the file for duplicate keys at every depth. If it finds one, Atlas refuses the write and names the key path.
- If a host CLI's add fails during a replace, Atlas reads the file back. When the file holds the requested entry, Atlas updates its record. When the old entry is still there unchanged, the record stays. Otherwise Atlas drops the record. If Atlas cannot read the file, it reports a reconciliation error and keeps the previous record. Atlas exits 1 in every case.
- When the user edits an entry Atlas wrote, Atlas reports the edit and neither updates nor removes it.

## Journals and recovery

- Every deletion of a copy goes through a removal journal, so a rerun finishes an interrupted removal or retirement.
- Atlas moves or deletes a copy only through the path it recorded.
- Before recovery moves a copy, it repeats the checks of a fresh removal. It keeps a copy the user changed after the interruption. It prints the command that deletes the copy when the rules under Printed commands allow one. Generated Python caches do not count as a change. Recovery records them in the journal before it moves the copy.
- Once a copy sits in its staging folder, recovery deletes the staged files that still match the journal and leaves whatever now sits at the copy's path. Staged files that do not match stay for manual review.
- Recovery puts back a staged copy that is or holds a source folder, only through the recorded path. Until that path leads where it did, sync, skill add, skill remove and doctor stop.
- A journal without a recorded staging identity, or whose staging folder came with a copied project or profile, proves nothing. Recovery drops it, leaves the copy's path alone and removes the staging folder only with `rmdir`.
- Atlas prints the command that moves a `previous` folder back only when it holds every recorded entry of the copy, with the same content, at the path the journal names, reached without a link, and the journal recorded a staging identity.
- An install journal that recovery does not only drop stops sync before any change when a link breaks its recorded route or Atlas cannot read its staging path.
- A stop message names a changed link or folder only when the journal proves which one changed.
- Removal cleanup stops when the step it finds differs from the plan. Install cleanup inspects its journal again and trusts that inspection over the plan.
- Sync checks every journal in the scope before it recovers any, so one journal that stops sync stops all recovery.
- An in-place update checks entry kinds and case-folded renames before its journal exists. Recovery stops and names the file when the user deleted, edited or added a file of the update after the interruption. Generated Python caches for scripts of either pin are the exception. The update and its recovery delete them before they move files. They do not journal those deletions, because recovery finds the caches again by the same rule. Both still check every file that either pin ships.
- One window stays open by decision. If an update stops after its journal records entry N and before it deletes N, and the user then deletes exactly N, recovery takes that deletion for its own. Closing it would need a second journal write per deleted entry.
- While a selected skill fails to load or to plan, sync writes guidance and changes no skill file, journal, skill state or retirement.
- `atlas skill remove` with an unknown name changes nothing and reads no other skill's journal.

## Write locks

- Two commands never hold a write lock at once. Atlas publishes a lock and each claim with an operation that refuses an existing entry, so a crash leaves no lock without an owner and no empty claim.
- A command takes over a lock only when every owner and claim in it belongs to a stopped process of this machine. A lock that Atlas cannot prove stale, or cannot claim without replacing a file, stays held.
- The machine identity survives a host name change. A lock without a readable machine identity never counts as this machine's.
- Doctor reports a takeover only when the takeover check accepts it.
- Contention ends with the lock or the held message, never with a file error.
- Cleanup removes only the `.atlas-write-lock-<uuid>` folders that crashed commands left, and only when it can read them.

## Guidance writes

- No guidance write reaches a skill path that the command's scope records. The protected set holds the requested path, every recorded copy destination, and every journal's route, staging folder and `previous` folder, both as recorded and as links resolve now.
- A broken link protects the link and the path it names. Any other path Atlas cannot resolve stops the write with a message that names it, except under a journal that recovery only drops.
- Atlas refuses a guidance, bridge, scope removal or host configuration path that equals or nests with a protected path, in either direction.
- Atlas also refuses such a path when it or a folder above it resolves to a folder that holds `.atlas-skill.json`, which protects other scopes' copies. When it cannot check, the write stops.
- A journal that fails recovery's checks, an unsafe skill destination, an unreadable skill state, a selection change during sync or an unresolvable recorded path stops the command before it writes anything.
- One limit is known. Skills after a failed plan add no paths in that run.

## Doctor and sync agreement

- Doctor runs sync's checks on every skill copy, journal and recorded route with sync's code. It fails a line when sync would stop on that item, and only then, with sync's message. When the skill cache is missing, doctor cannot know a skill's file order, so its message names no file.
- Doctor finishes its other checks after a skill line fails.
- Doctor never prints a delete or move command for a folder that sync may still need. That covers a staging folder a journal names or may name, a folder a staging path reaches through a link, and a folder holding either.
- Doctor gives each staging folder and copy the advice sync gives for it, except that it withholds a delete or move command for a non-empty staging folder whose trailing id belongs to another record that sync recovers. A match by letter case never adds a delete or move command.
- While a journal stops sync, doctor gives no advice that assumes sync runs. It defers every other step until the user clears the stop.
- While a selected skill fails to load or to plan, doctor qualifies every line about skill work sync would do.
- Doctor reports a leftover only after it compares the physical paths of the host folders sync installs into. It promises a move or removal only when sync's install checks pass.
- Doctor names each host folder or subfolder it cannot list or search once, with the scans that skipped it. It still checks every recorded route and needed copy there.
- Without the pinned skill bundle, doctor fails a copy that ships Python bytecode when it cannot tell shipped bytecode from generated caches. Sync verifies that copy from the loaded skill, and the next sync stores the bundle.
- One limit is known. Doctor and the dry run check folder permissions before recovery deletes staging entries, but they cannot see an access control list, an immutable flag, another user's file in a sticky folder or a Windows file lock. When one of those blocks a delete, sync stops and names the entry, and doctor reports the cleanup as unfinished.

## Printed commands

- A printed step clears the stop it describes. Its rerun command repeats the scope options of the command that printed it, including `--home`.
- A delete command deletes the whole folder and nothing outside it. For a link, it deletes only the link.
- When an installed copy differs from its lock only in line endings, Atlas prints a delete command and a scoped sync rerun only when Git confirms the copy is outside a work tree. Missing Git, Git failures, timeouts and a redirected Git environment count as unknown and get no delete command. The command also requires local proof from this machine's install record for that folder identity and current lock, a real folder with no link on its parent path, and no selected or loaded skill source at or inside the copy.
- Atlas prints no delete command for an entry at a skill copy path that is neither a folder nor a link.
- Atlas prints no delete command for a non-empty staging folder that no journal identity proves Atlas created.
- Each command stands alone on its line, so pasting the whole line runs only that command.
- Atlas prints no delete command for a folder that a link or an unreadable folder along its path may make the user's.
- Atlas prints `git rm -r` only when Git would delete every entry of the folder.
- On Windows, a folder that holds links gets one command per link instead of a recursive delete.
- When Atlas cannot show that a command is safe, as for a folder too large to search or a path it cannot quote on one line, it prints none and says why.
- A printed path reads back literally in every POSIX shell and in PowerShell.
- A command printed from inside its target folder first leaves that folder on the same line.
- A move command moves the whole folder to one physical path. The line before it says to move any folder at that path aside.

## Links, letter case and paths

- Write checks compare exact physical paths.
- Doctor reads the letter case rule of each folder from that folder's own entries, and only below the project or home folder. Without a rule, it compares exact paths, or lower-case paths on Windows.
- Atlas reads a link target as the platform reads it. A target that names no single path keeps only the link.
- On Windows, Atlas also compares paths in the native spelling, so a subst or mapped drive, a folder mount or a junction cannot reach a protected path or Atlas state.
