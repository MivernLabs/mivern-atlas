---
title: Troubleshoot Atlas
description: Interpret doctor diagnostics and restore guidance, pins and installed skills.
---

Run `atlas doctor` from the project root or `atlas doctor --scope user` for a personal profile. Read the path and message together. A failure produces exit code 1. Warnings and information can appear in a successful run.

## Configuration and packs

| Doctor reports | What to do |
| --- | --- |
| Missing project state or manifest | Run `atlas init` from the project root. If you expected an existing project, check your working directory first. |
| No personal guidance profile | Run `atlas init --scope user`. Use the same `--home` as the other profile commands if you tested in an alternate home. |
| Both root and legacy manifests exist | Reconcile the selections and keep them in root `atlas.json`. If doctor reports only a legacy manifest, move it to the root before syncing. |
| Invalid manifest, lock or skill file | Check the named file and schema. Restore a known good copy or correct the reported field. See [configuration](https://docs.mivern.ai/concepts/configuration). |
| Lock is missing or stale | Run sync in the same scope to rebuild the guidance lock from verified selections. |
| Unknown pack, unavailable version or missing local directory | Check the selected name, the source alias and its path. Restore the required version or use an Atlas build that includes the bundled pin. |
| No verified cached copy | Run an online sync. Check that the GitHub commit and catalog path still exist and that your token can read them. |
| Pack checksum differs or a version changed in place | Restore the original content. Publish the change under a new version and select it deliberately. |
| The source resolves outside the personal profile | Move or copy the catalog into the profile if it should travel with a clone. Keep the same content for existing pins. |
| The source reads guidance and skills from different folders | This is informational. Keep both paths available for any selections that use them. |
| Two generated aliases name the same pack folder | Keep one selection and remove the redundant alias-qualified pack using the command shown. |
| A scoped directory is missing, unsafe or duplicates the case of another path | Restore the directory or reconcile the manifest with the real path. Use [valid scope paths](https://docs.mivern.ai/guides/monorepo). |
| A pack appears at the root or ancestor and again in a child | Keep the selection at the narrowest level that serves all intended consumers. Remove the redundant selection from its scope. |

## Guidance and hosts

| Doctor reports | What to do |
| --- | --- |
| Generated guidance is missing or stale | Run sync in the corresponding scope. Review changes to authored rule files and pins. |
| Managed markers or checksum are invalid | Move edits into authored rules and restore the intact managed section. See [recovery](https://docs.mivern.ai/guides/recovery). |
| Missing Claude import | Add `@AGENTS.md` to that level's `CLAUDE.md` or `@../AGENTS.md` to its `.claude/CLAUDE.md`. |
| Old `.atlas/AGENTS.md` or a link to it | Run sync to migrate verified legacy guidance to root `AGENTS.md`. Remove the old link from authored guidance. |
| Size warning for Antigravity or Codex | Reduce repeated or broad rules. Doctor warns over 24,000 bytes per project instruction file for Antigravity, and over 32,768 bytes per file or root-to-scope chain for Codex's default budget. |
| Missing or small Codex budget | Run personal sync to set a missing `project_doc_max_bytes`. To change an existing value or fix an invalid one, edit the cited Codex config file. Atlas recommends at least 65,536 bytes. |
| No personal guidance hosts selected | Check `atlas hosts --scope user` and the manifest's `hosts` field. Add an intended host or leave the profile with no outputs. |
| A host is unsupported for user guidance | Check its [supported destinations](https://docs.mivern.ai/reference/hosts). Configure personal rules through the host if Atlas has no instruction target. |
| A home override was ignored or could not be resolved | Check `CODEX_HOME` or `COPILOT_HOME`, its link target and the selected home. |
| A state or destination path is unsafe | Check the named path for links, invalid file types or destinations outside the allowed root. Use a real `.atlas` directory and regular rule files. |

## Skills and interrupted writes

| Doctor reports | What to do |
| --- | --- |
| Atlas has a guidance or skill write lock | Wait for the writer. If the process stopped, confirm that no writer remains, then follow [recovery](https://docs.mivern.ai/guides/recovery). |
| A recorded skill install is missing | Run sync. If sync reports a missing or stale skill lock, repeat `atlas skill add` with the intended pinned source. |
| A skill path was skipped | Compare its requested hosts with the current profile and host detection. Legacy paths outside the selected home are skipped. |
| A transaction or staging directory needs review | Try sync for a recorded transaction. Preserve and inspect the files if Atlas cannot recover it or if the staging directory has no matching record. |
| Duplicate copies of a skill | Compare the listed directories and check which copies each host discovers. Keep the intended copy and resolve any obsolete unmanaged copy in its own host directory. |
| Malformed skill metadata | Inspect the cited `SKILL.md` and restore the metadata from its source. |
| No atomic no-replace rename | Avoid concurrent changes to skill destinations while Atlas publishes or restores them. |
