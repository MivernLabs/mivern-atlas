---
title: Update pack pins
description: Move a guidance pack to a new version and verify the resulting changes.
---

Keep the old version available until consumers no longer use it. Publish changed resources under a new version. For bundled packs, install an Atlas build with the desired version.

Run these commands from the project root to update all root and nested selections and check the resulting files.

```sh
atlas update --dry-run
atlas update
atlas doctor
```

Atlas validates current selections first and reports each pin whose version changed. Review the manifest, lock and guidance diff. Commit the files together.

Pass pack names to update only those packs. Use `--path <scope>` to limit the update to one configured project scope. Use `--scope user` to update your personal profile. To pin one pack to an exact version, add it with `@version`.

```sh
atlas update core typescript
atlas update react --path apps/web
atlas add core@1.2.0
```

## Choose updates in a terminal

Run `atlas update -i` to review changes grouped by scope. Patch and minor updates start checked. Major updates start unchecked. Move to a row to see its source and which sections changed. Press Space to toggle a row. Press Enter to apply the checked updates. Esc or Ctrl+C in the picker cancels without writing. After you press Enter, Atlas finishes the write.

Run `atlas update -i --path apps/web` for one project scope. Run `atlas update -i --scope user` for your personal profile. Atlas checks whether `atlas.json` changed while the picker was open. Run the command again if Atlas reports a change.

## Browse available packs

Run `atlas add` without pack names to browse available packs. Pass `--path` or `--scope user` to set the target. The picker shows descriptions and marks packs you already selected. Run `atlas packs` to list available packs in a script.

## Update a GitHub catalog

For a GitHub catalog, `atlas update` searches within the configured commit. List your sources, then preview moving the alias to a branch, tag or full commit SHA.

```sh
atlas source list
atlas source update team --ref main --dry-run
atlas source update team --ref main
atlas update
atlas doctor
```

The new commit must contain the unchanged content of every pack and skill pinned from that alias. If a pin changed, ask the catalog maintainer to restore it, or remove that selection and add it back after the move. Keep the old commit reachable under a tag so older checkouts can still fetch it. Use [`atlas skill update`](https://docs.mivern.ai/atlas/guides/install-skills#refresh-selected-skills) to advance skill pins.

Use `atlas source remove team` to unregister an unused source. Atlas lists the selections to remove first if the alias is still in use.
