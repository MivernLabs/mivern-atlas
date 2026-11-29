---
title: Pack descriptor
description: Look up the fields in a versioned pack descriptor.
---

A pack descriptor is a JSON file named for its exact version inside the pack directory. For example, use `packs/review/1.0.0.json`. Atlas rejects unknown fields in the descriptor and its resources.

| Field | Value |
| --- | --- |
| `schema` | Required. Use `1`. |
| `name` | Required. Match the directory name. Start with a lowercase letter and use lowercase letters, digits and hyphens. |
| `version` | Required. Match the exact stable version in the filename. |
| `description` | Optional. Use one plain line of 1 to 120 Unicode code points. Atlas rejects leading and trailing whitespace, line breaks, unpaired surrogates, control characters and invisible formatting characters. |
| `resources` | Required array with at least one resource. Each resource has a `kind` of `instructions` or `skill` and a `path` relative to the pack directory. |

Use forward slashes in resource paths. Atlas rejects resource paths that differ only in letter case. Instruction paths end in `.md`. Atlas joins instructions in descriptor order. Skill paths name directories that contain `SKILL.md`.

The `description` field requires version 0.3.0 of Atlas or later. Omit it in third-party catalogs that must support Atlas 0.2.0. Atlas uses the field in `atlas packs`. If you omit it, Atlas uses the instructions' introductory paragraph or title. Changing `description` does not change lock digests.

See [Write your own pack](https://docs.mivern.ai/atlas/guides/write-a-pack) for an example.
