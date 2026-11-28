---
title: Update pack pins
description: Move a guidance pack to a new version and verify the resulting changes.
---

Keep the old version available until consumers no longer use it. Publish changed resources under a new version. For bundled packs, install an Atlas build with the desired version.

Run these commands from the project root to update all root and nested selections and check the resulting files.

```sh
atlas update
atlas doctor
```

Atlas validates current selections first and reports each pin whose version changed. Review the manifest, lock and guidance diff. Commit the files together.

To move just one selected pack, add its exact version again. Use `--path <scope>` for a nested scope and `--scope user` for a personal profile. Use the name alone to remove a pin.

```sh
atlas add core@1.1.0
atlas remove core
```

For a GitHub catalog, `update` searches within the configured commit. To adopt a newer commit, register the same alias with the new ref first. The new catalog snapshot must still contain the unchanged old versions needed by your pins. Then run `atlas update`.

For installed skills, repeat [the skill install command](https://docs.mivern.ai/guides/install-skills) at the desired version or revision.
