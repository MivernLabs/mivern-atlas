---
title: Manifests and lockfiles
description: Learn which Atlas files describe your intent and which record the resolved content.
---

The [guidance manifest](https://docs.mivern.ai/atlas/reference/manifest) records selected packs and exact versions, optional sources, project scopes and personal host choices. Sourced pack pins also carry the instruction checksum. Atlas writes schema 2 and reads schema 1 for existing setups.

The [guidance lockfile](https://docs.mivern.ai/atlas/reference/lockfile) records the version, normalized content checksum and source for every resolved pack. GitHub entries also record the commit. Root and nested scopes have independent lock entries. Keep the manifest, lock and generated guidance together in Git so a checkout can validate the same inputs.

Skills use [their own files](https://docs.mivern.ai/atlas/reference/skill-files). Atlas leaves its cache and local install records outside the shared state. It can rebuild the cache online and use the shared lock to verify the result.

## Choose the file to edit

| To change | Where to start |
| --- | --- |
| Local rules | Edit `.atlas/rules/` in the relevant scope. For nested project rules, use `.atlas/scopes/<path>/`. |
| Selected packs | Use `atlas add` and `atlas remove`. Run `atlas update` when you want newer pins. |
| Where Atlas reads a GitHub catalog | Change the source's commit in `atlas.json` using the [update guide](https://docs.mivern.ai/atlas/guides/update-packs). |
| Which hosts receive personal guidance | Set `hosts` in `~/.atlas/atlas.json`. Omit it for detection or use an empty array to select none. |
| Installed skills | Use `atlas skill add` to install or refresh and `atlas skill remove` to remove. See [remove a skill](https://docs.mivern.ai/atlas/guides/install-skills#remove-a-skill-or-change-its-source) to change a source. |

A route is a path Atlas records to a source or an installed copy. A receipt is the machine-local record of installed destinations that Atlas uses to track ownership. Keep receipts out of Git. Commit the project manifests, locks, authored rules and generated artifacts listed in [file locations](https://docs.mivern.ai/atlas/reference/files).

After editing a rule or manifest, review `atlas sync --dry-run`, run `atlas sync` and check `atlas doctor`. Pass `--scope user` for personal state. If using an alternate home, pass the same `--home <dir>` on each command.
