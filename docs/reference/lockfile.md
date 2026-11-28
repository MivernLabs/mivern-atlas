---
title: atlas.lock.json
description: Look up the checksum, source and version records in the guidance lock.
---

Atlas writes the guidance lock alongside the manifest. Commit it with the manifest and generated guidance.

```json
{
  "schema": 1,
  "packs": {
    "core": {
      "version": "1.2.0",
      "sha256": "fccc961e9005b4ee559c750916d415b0eb2a331ab6b91916d4eafe4d1e348b68",
      "source": "atlas"
    }
  }
}
```

The lock has a required `schema` of `1` and a required root `packs` object. If a project has nested scopes, the lock can contain a `scopes` object. Each scope entry has its own `packs` object in the same format. Atlas sorts entries when it writes the lock.

| Pack entry field | Meaning |
| --- | --- |
| `version` | Exact version selected for this pack. |
| `sha256` | SHA-256 of the instruction text after normalizing CRLF to LF and trimming surrounding whitespace. |
| `source` | `atlas` for bundled content, `path:<route>` for a local catalog, or `github:<owner>/<repo>:<path>` for a GitHub catalog. The final path may be empty. |
| `commit` | Git commit for a GitHub entry. Atlas writes the resolved SHA. |

This lock covers pack instructions. Rule files are inputs to the generated guidance checksum. Skills have [separate lock records](https://docs.mivern.ai/atlas/reference/skill-files).

If doctor reports that a valid lock is missing or stale, run `atlas sync` in the same scope. If it reports a checksum mismatch, restore the locked content or select an intentional new version. If the lock is malformed, restore a known good copy before syncing.
