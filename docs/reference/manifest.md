---
title: atlas.json
description: Look up the fields in the project and personal guidance manifest.
---

Atlas reads `atlas.json` at the project root or `~/.atlas/atlas.json` for a personal profile.

```json
{
  "schema": 2,
  "packs": { "core": "1.2.0" },
  "sources": { "team": "./team-packs" },
  "scopes": {
    "apps/web": { "packs": { "react": "1.0.0" } }
  }
}
```

| Field | Value |
| --- | --- |
| `schema` | Required. Atlas writes `2` and accepts `1` for existing manifests. |
| `packs` | Required object. Use `{}` for no root packs. Object order determines rendering order. |
| `sources` | Optional object keyed by source alias. |
| `scopes` | Optional project-only object keyed by normalized project-relative directory. Each entry contains only its own `packs` object. |
| `hosts` | Optional array of [host IDs](https://docs.mivern.ai/atlas/reference/hosts) for personal profiles. Omit to detect hosts. An empty array selects none. |

A pack name or source alias starts with a lowercase letter and contains lowercase letters, digits or hyphens. A bundled pack uses its name as the key and an exact version string as the value. A sourced pack uses `alias/name` as the key and an object with `version` and `sha256` as the value. The checksum is 64 lowercase hexadecimal characters. Atlas writes the checksum when you select a sourced pack.

## Source values

| Kind | Value |
| --- | --- |
| Local catalog | A path relative to the project root or selected home. For personal profiles, Atlas also accepts absolute local paths and can store them as relative routes. |
| GitHub catalog | An object with `repo` (an `owner/repo` name or HTTPS GitHub URL), `ref` (a full lowercase 40-character commit SHA) and an optional repository-relative `path`. |
| Split route | A schema 2 object with exactly two relative local paths, `guidance` and `skills`. Atlas uses this when upgrading a profile whose legacy paths resolved to different folders. |

`atlas source add` resolves a branch or tag before saving a source. In schema 2, a local route beginning with a `..` component resolves from the physical path of the project or selected home. Schema 1 can resolve personal guidance and skill routes differently when a symlink is in the home path. A command that writes a schema 1 manifest upgrades it while preserving those routes. If you re-register a split alias and an installed skill still uses it, Atlas keeps its skill route and updates the guidance route.

For projects with a legacy `.atlas/atlas.json`, move it to root `atlas.json` and run sync. If both files exist, reconcile their contents first.
