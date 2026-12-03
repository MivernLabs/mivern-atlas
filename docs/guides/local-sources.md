---
title: Use a local catalog
description: Register a local folder as a pack source or select a versioned descriptor directly.
---

Start with a [catalog folder](https://docs.mivern.ai/atlas/guides/write-a-pack) containing directories named for its packs. From an initialized project, register that folder and select a pack by alias.

```sh
atlas source add team ./team-packs
atlas add team/review
```

Keep the folder available at the resulting relative path. To share a project, commit an in-repository catalog or ensure other contributors have the same relative layout for a catalog outside the repository. A local rule-only pack can also use a file such as `team-packs/review/1.0.0.md` without a descriptor. If both files exist at the same version, Atlas uses the JSON descriptor. Use a descriptor when you distribute skills. Pack descriptors and Markdown files must be UTF-8.

If an earlier Atlas pinned a local pack from a file that is not UTF-8, save the file as UTF-8. To accept the current contents, run `atlas remove <pack>`, then `atlas add <pack>@<version>` with the version already pinned. Sync and doctor print both commands with the options for that selection. Removing clears the pack's disabled sections. Adding it again moves the pack to the end of the pack order.

If several local selections changed, including the same pack in several scopes, run all the printed remove commands before running the add commands. A remove saves the selection change even when other changed pins block sync. Atlas lists those pins, leaves guidance and skills as they were, and exits with code 1. After you add the packs back, run `atlas sync`.

If the file changed by mistake, restore its pinned contents. Publish intended edits under a new version file.

To add a local descriptor without naming a source first, use its path. Atlas assigns a `local-…` alias. Use one method per pack to avoid selecting the same rules twice.

```sh
atlas add ./team-packs/review/1.0.0.json
```

For a personal profile, put the catalog under `~/.atlas` so a profile clone carries it along. Run `atlas source add` with the catalog path and `--scope user`. Atlas stores personal local paths relative to the selected home where possible. A source outside the profile needs its own checkout. See [clone a profile](https://docs.mivern.ai/atlas/guides/clone-profile) for the list of shared files.

When Atlas reports an unknown pack source, its `atlas source add` step includes the scope options you used, including `--home`. Replace `<path-or-repo>` with your catalog path or repository.
