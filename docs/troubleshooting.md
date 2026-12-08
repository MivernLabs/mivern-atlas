---
title: Troubleshoot Atlas
description: Interpret doctor diagnostics and restore guidance, pins and installed skills.
---

Run `atlas doctor` from the project root or `atlas doctor --scope user` for a personal profile. Read the path and message together. A failure produces exit code 1. Warnings and information can appear in a successful run.

When you pass `--home`, `~/` in Atlas messages refers to the home you selected.

If an unexpected error includes a version and an issue link, rerun the command with `ATLAS_DEBUG=1` to get the stack trace. Include the command, version and error when you report the issue.

## Search by message

The examples use `<name>`, `<alias>` and `<path>` for values that Atlas prints.

| Message | What to do |
| --- | --- |
| `Select one skill with --name. Available:` | Pass `--name` with one of the listed skill folder names. |
| `Cannot verify skill transaction record <path>` | Use doctor to find the matching staging folder, then follow the [manual skill recovery steps](https://docs.mivern.ai/atlas/guides/recovery#interrupted-skill-publication-or-removal). |
| `Atlas has a write lock.` | Wait for the other Atlas command to finish. If no Atlas command is running, remove the lock at the path shown, then rerun the command. |
| `Destination <path> -> <path> overlaps skill path <path>.` | A guidance file leads into a skill copy, its staging folder or a path that an interrupted skill install or removal records. Replace the link at the guidance path with its own file, or point it outside skill folders, then rerun the command. |
| `Atlas cannot resolve skill path <path>` | A recorded skill path passes through a folder Atlas may not search or through more than 40 links. Follow the step in the message, then rerun the command. |
| `Destination <path> -> <path> lies in skill copy <path>, which holds .atlas-skill.json.` | A guidance, bridge or host configuration file leads into a skill copy that some project or scope installed. Replace the link at the guidance path with a file, or move the file outside skill folders. If Atlas did not install that folder, delete its `.atlas-skill.json`, then rerun the command. |
| `Atlas cannot check <path> for a skill copy` | Atlas cannot resolve that path or read a folder above it, so it cannot tell whether the write lands in a skill copy. Follow the step in the message, then rerun the command. |
| `Missing .atlas directory.` | Run `atlas init` in the project root or `atlas init --scope user` for a personal profile. |
| `Unknown pack source "<alias>".` | Check the alias in `atlas.json` or register it with `atlas source add <alias> <path-or-repo>`. |
| `The GitHub API rate limit was reached.` | Wait for the limit to reset and rerun the command. For unauthenticated requests, set `GH_TOKEN` or `GITHUB_TOKEN` or sign in with `gh` for a higher limit. |
| `Atlas registered it as a local path.` | To register a GitHub catalog, use a new alias, an `https://github.com/` URL and `--ref`. |
| `Source "<alias>" already exists in atlas.json.` | For a GitHub alias, edit its existing `ref` and run `atlas update`. See the [GitHub update steps](https://docs.mivern.ai/atlas/guides/update-packs). |
| `No user hosts detected. Run atlas hosts --scope user or select a host with --host.` | Set the profile's `hosts` list or make the host detectable so personal sync can find it too. |
| `"<path>" has local edits. Back it up before reinstalling.` | Back up and remove the installed copy, then sync. See [recovery](https://docs.mivern.ai/atlas/guides/recovery#an-edited-skill-copy). |
| `The Atlas section in <path> was edited.` | Move the edits into the authored rules and run sync. Sync accepts the section once the rules render the same text. To discard edits the rules cannot reproduce, delete the managed block and run sync. |
| `Missing or stale lock for skill "<name>".` | Restore the matching skill lock from Git or rerun the printed `atlas skill add` command. When there is no pin, Atlas says `with the same source and hosts`. When an older pin still exists, the fallback says `with its pinned source and hosts`. Follow any source restore steps first. Personal scope repeats its scope options, including `--home`. |
| `Skill "<name>" has a lock entry but no selection.` | A removal stopped between its two state writes. Run the printed `atlas skill remove` command to clear the entry. |
| `Skill "<name>" has an interrupted adoption at <path>.` | Rerun the printed `atlas skill add` command with the same source and hosts, then rerun the removal. See [recovery](https://docs.mivern.ai/atlas/guides/recovery#interrupted-skill-publication-or-removal). |
| `Skill "<name>" is already declared from a different source.` | Run `atlas skill remove <name>`, then add the new source. See [remove a skill](https://docs.mivern.ai/atlas/guides/install-skills#remove-a-skill-or-change-its-source). |
| `For a GitHub skill, provide --ref and --path to its skill directory.` | Pass an HTTPS GitHub URL, a commit or ref and the path to the directory containing `SKILL.md`. |
| `Pass --ref with a GitHub commit, tag or branch.` | Provide a ref when registering a GitHub catalog. |
| `The skill directory is missing SKILL.md.` | Point at the skill directory itself. Use `./` for a relative local folder. |
| `No verified cached copy of "<name>". Run atlas sync online first.` | Run the printed sync command without `--offline` and check your access to the pinned commit. Personal scope repeats its scope options, including `--home`. For a skill, Atlas includes the word `skill` before the name. |
| `Both atlas.json and .atlas/atlas.json exist. Reconcile the files and keep the selection in root atlas.json.` | Preserve the intended selections in root `atlas.json` before moving the legacy file out of the way. |
| `The install record for "<name>" points to the old config <path>.` | You moved or copied the project, or changed a host config path variable (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`, `COPILOT_HOME`, `XDG_CONFIG_HOME`, `APPDATA`, `GOOSE_PATH_ROOT`, `CLINE_MCP_SETTINGS_PATH`, `CLINE_DATA_DIR` or `CLINE_DIR`). Delete the stale entry from `.atlas/mcp-installs.json` (or `~/.atlas/mcp-installs.json` for user scope), then rerun Atlas. |
| `The entry changed during sync. Rerun Atlas to inspect it.` | Another process changed the host MCP config while Atlas was syncing. Rerun `atlas sync` to inspect the current file. |
| `The entry changed since Atlas wrote it.` | The MCP entry no longer matches this machine's `.atlas/mcp-installs.json` hash, either from a manual edit or an interrupted replacement. Restore the entry's installed contents, remove it in the host and rerun `atlas sync` to restore ownership, or run `atlas mcp remove <name>` to keep your edits. |
| `An entry already exists without a local Atlas install record.` | The host config holds a differing unowned entry with the same server name. Choose another server name, or remove the existing entry in the host and rerun Atlas. |
| `Expected a standalone config file at <path>.` | The host MCP config file is a symlink or hard link. Replace it with a regular standalone file so Atlas can read and update it safely. |
| `<Host> CLI timed out.` | Atlas waits 10 seconds for each host CLI call. Check whether the host CLI is prompting, updating or stalled, verify the host config file, then rerun `atlas sync`. |
| `Gemini does not trust this project.` or `Atlas could not confirm Gemini trusts this project.` | Open Gemini CLI in the project and run `/permissions` to trust the folder, then rerun Atlas. |
| `The rule changed after staging.` (`[proposal-stale]`) | The target rule file changed after the agent staged the proposal. Run `atlas rules decline <id>` and ask for a new proposal. |

## Configuration and packs

| Doctor reports | What to do |
| --- | --- |
| Missing project state or manifest | Run `atlas init` from the project root. If you expected an existing project, check your working directory first. |
| No personal guidance profile | Run `atlas init --scope user`. Use the same `--home` as the other profile commands if you tested in an alternate home. |
| Both root and legacy manifests exist | Reconcile the selections and keep them in root `atlas.json`. If doctor reports only a legacy manifest, move it to the root before syncing. |
| Invalid manifest, lock or skill file | Check the named file and schema. Restore a known good copy or correct the reported field. See [configuration](https://docs.mivern.ai/atlas/concepts/configuration). |
| Lock is missing or stale | Run sync in the same scope to rebuild the guidance lock from verified selections. |
| Unknown pack, unavailable version or missing local directory | Check the selected name, the source alias and its path. Restore the required version or use an Atlas build that includes the bundled pin. |
| No verified cached copy | Run an online sync. Check that the GitHub commit and catalog path still exist and that your environment token, `gh` login, Git HTTPS credential helper, or SSH key has read access. |
| Pack checksum differs or a version changed in place | If the change was a mistake, restore the pinned contents. Publish intended edits under a new version and select it deliberately. To keep the current contents of a local pack, use the printed remove and add commands to select the same version again. If several local pins changed, run every listed remove before the adds. |
| The source resolves outside the personal profile | Move or copy the catalog into the profile if it should travel with a clone. Keep the same content for existing pins. |
| The source reads guidance and skills from different folders | This is informational. Keep both paths available for any selections that use them. |
| Two generated aliases name the same pack folder | Keep one selection and remove the redundant alias-qualified pack using the command shown. |
| A scoped directory is missing, unsafe or duplicates the case of another path | Restore the directory or reconcile the manifest with the real path. Use [valid scope paths](https://docs.mivern.ai/atlas/guides/monorepo). |
| Managed guidance remains for a scope that atlas.json no longer selects | Run the `atlas scope remove` command shown. It deletes generated-only output and keeps authored text. |
| A pack appears at the root or ancestor and again in a child | Keep the selection at the narrowest level that serves all intended consumers. Remove the redundant selection from its scope. |

## Guidance and hosts

| Doctor reports | What to do |
| --- | --- |
| Generated guidance is missing or stale | Run sync in the corresponding scope. Review changes to authored rule files and pins. |
| Managed markers or checksum are invalid | Save edits in authored rules, then restore the intact managed section or remove the edited block before syncing. See [recovery](https://docs.mivern.ai/atlas/guides/recovery). |
| Missing Claude import | Add `@AGENTS.md` to that level's `CLAUDE.md` or `@../AGENTS.md` to its `.claude/CLAUDE.md`. |
| Claude Code skips root guidance in a scoped folder | Start Claude Code at the repository root, or choose Yes instead of pressing Enter to allow external imports in one interactive session in that clone. Run that interactive session before running `claude -p` from a scoped folder, and check [project instructions](https://docs.mivern.ai/atlas/reference/hosts#project-instructions) for how Claude Code keeps that choice per clone. |
| Old `.atlas/AGENTS.md` or a link to it | Run sync to migrate verified legacy guidance to root `AGENTS.md`. Remove the old link from authored guidance. |
| Guidance over budget for Antigravity or Codex | After upgrading from 0.4, doctor fails on overages for hosts listed in the project's `atlas.json` and for targeted personal Antigravity profiles where earlier versions warned. Projects that omit `hosts` get warnings for overages. Follow the listed `atlas rules disable` commands, shorten authored rules, or raise `project_doc_max_bytes` in `~/.codex/config.toml` for Codex. If inherited files put Codex over its limit, doctor names them. |
| Ancestor guidance link points to another folder | Atlas skips ancestor symlinks outside the project root that point to another folder and records `The guidance link points to another folder.` on the Codex budget entry. Codex follows those symlinks, so inspect the linked file manually if you rely on Codex's byte budget. |
| Missing or small Codex budget | Run personal sync to set a missing `project_doc_max_bytes`. To change an existing value or fix an invalid one, edit the cited Codex config file. Atlas recommends at least 65,536 bytes. |
| No personal guidance hosts selected | Check `atlas hosts --scope user` and the manifest's `hosts` field. Add an intended host or leave the profile with no outputs. |
| A host is unsupported for user guidance | Check its [supported destinations](https://docs.mivern.ai/atlas/reference/hosts). Configure personal rules through the host if Atlas has no instruction target. |
| A home override was ignored or could not be resolved | Check `CODEX_HOME` or `COPILOT_HOME`, its link target and the selected home. |
| A state or destination path is unsafe | Check the named path for links, invalid file types or destinations outside the allowed root. Use a real `.atlas` directory and regular rule files. |

## Skills and interrupted writes

| Doctor reports | What to do |
| --- | --- |
| Atlas has a guidance or skill write lock | Wait for the writer. The next command takes over a lock whose process stopped on this machine. For a lock from another machine or an older Atlas, confirm that no writer remains, then follow [recovery](https://docs.mivern.ai/atlas/guides/recovery). |
| A recorded skill install is missing | Run sync. |
| Missing or stale lock for a skill | Restore `atlas.skills.lock.json` from version control, or repeat `atlas skill add` with the source and hosts Atlas names. |
| A managed skill copy has local edits | Follow [recovery](https://docs.mivern.ai/atlas/guides/recovery) to back up the copy before sync restores it. |
| A skill path was skipped | Compare its requested hosts with the current profile and host detection. Legacy paths outside the selected home are skipped. |
| A transaction or staging directory needs review | Try sync for a recorded transaction. Preserve and inspect the files if Atlas cannot recover it or if the staging directory has no matching record. |
| Duplicate copies of a skill | Compare the listed directories and check which copies each host discovers. Keep the intended copy and resolve any obsolete unmanaged copy in its own host directory. |
| Malformed skill metadata | Inspect the cited `SKILL.md` and restore the metadata from its source. |
| No atomic no-replace rename | Avoid concurrent changes to skill destinations while Atlas publishes or restores them. |

## MCP servers and rule proposals

| Doctor or command reports | What to do |
| --- | --- |
| Host CLI is unavailable | Install the host CLI and put it on `PATH`. On Windows, put the native executable on `PATH`, or put Node.js and the npm global bin directory on `PATH` for Cline, Codex, Copilot CLI or Gemini CLI. For CI checks without host CLIs, commit the matching project MCP config file. Hosts that Atlas edits directly need no host CLI. |
| Matching MCP entry is unowned (`Up to date. Atlas has no local ownership record.`) | This is normal on a fresh clone, or after a host write succeeded without saving `.atlas/mcp-installs.json`. Removing the selection leaves an unowned entry in place. To establish Atlas ownership on this machine, confirm the entry in the host config, remove it in the host and rerun `atlas sync`. |
| Owned MCP entry was edited (`Edited entry`) | Either you edited the entry or an interrupted replacement wrote the host config before Atlas updated `.atlas/mcp-installs.json`. Restore the installed contents in the host config, remove the entry in the host and rerun `atlas sync` to restore ownership, or run `atlas mcp remove <name>` to keep your edits and drop the local record. |
| MCP entry is missing after a failed Claude Code or Copilot CLI user-config update | Claude Code and Copilot CLI remove an existing user-config entry before adding the replacement. Fix the reported host failure and run `atlas sync --scope user` to add the entry back. |
| Install record points to an old config path | Moving or copying a project, or changing `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`, `COPILOT_HOME`, `XDG_CONFIG_HOME`, `APPDATA`, `GOOSE_PATH_ROOT`, `CLINE_MCP_SETTINGS_PATH`, `CLINE_DATA_DIR` or `CLINE_DIR`, leaves a stale absolute path in `.atlas/mcp-installs.json`. Delete that record from `.atlas/mcp-installs.json` (or `~/.atlas/mcp-installs.json`) and rerun Atlas. |
| Gemini CLI project folder is untrusted or trust could not be confirmed | Open Gemini CLI in the project and run `/permissions` to trust the folder. On Windows when Atlas cannot verify Gemini system settings, use `--host gemini` for `atlas mcp add` or manage the entry in Gemini CLI. |
| Host CLI could change or expand other MCP entries, or collapse a duplicate key | Codex, Copilot CLI and Gemini CLI rewrite their MCP server tables on update. Muse Code and Cline save their whole settings file and keep one copy of a repeated JSON key, so Atlas refuses their CLI writes when the file holds a duplicate key and names the key path. Review the named entries and fields, or remove the named duplicate key, before rerunning Atlas. See [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers#pre-write-checks-and-cli-failures). |
| Rule proposal is stale (`[proposal-stale]`) | The target rule file changed after staging. Run `atlas rules decline <id>` and ask the agent for a fresh proposal. |
| Rule proposal approved, then guidance sync failed (`synced: false`) | `atlas rules approve <id>` wrote the authored rule and removed the proposal before sync failed. Fix the reported sync error and run `atlas sync` (passing `--scope user` and `--home` if personal) to render the rule. See [register the MCP server](https://docs.mivern.ai/atlas/guides/mcp-server#review-a-rule-proposal). |
