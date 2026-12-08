---
title: atlas.json
description: Look up the fields in the project and personal guidance manifest.
---

Atlas reads `atlas.json` at the project root or `~/.atlas/atlas.json` for a personal profile.

```json
{
  "schema": 2,
  "packs": { "core": "1.2.0" },
  "disabled": {
    "core": ["Spacing within functions", { "heading": "Examples", "occurrence": 2 }]
  },
  "sources": { "team": "./team-packs" },
  "scopes": {
    "apps/web": { "packs": { "react": "1.0.0" } }
  }
}
```

| Field | Value |
| --- | --- |
| `schema` | Required. Atlas reads `1`, `2` and `3`. Atlas writes `3` when at least one MCP server is selected and `2` otherwise. |
| `packs` | Required object. Use `{}` for no root packs. Object order determines rendering order. |
| `sources` | Optional object keyed by source alias. |
| `disabled` | Optional object that turns off pack sections. See [disabled sections](#disabled-sections). |
| `scopes` | Optional project-only object keyed by normalized project-relative directory. Each entry contains its own `packs` object and an optional `disabled` object. |
| `mcp` | Optional schema 3 object for selected [MCP servers](#mcp-servers). Atlas accepts it at the project root or in a personal profile. |
| `hosts` | Optional array of [host IDs](https://docs.mivern.ai/atlas/reference/hosts). In a project, this selects hosts for guidance budget checks at the root and in each configured scope. It also sets the default hosts for `atlas mcp add`. Doctor fails on budget overages for listed project hosts. Omit it to check all registered hosts with a supported budget and report overages as warnings. In a personal profile, this selects which hosts receive guidance. Omit it to detect hosts. An empty array selects none. |

A pack name or source alias starts with a lowercase letter and contains lowercase letters, digits or hyphens. A bundled pack uses its name as the key and an exact version string as the value. A sourced pack uses `alias/name` as the key and an object with `version` and `sha256` as the value. The checksum is 64 lowercase hexadecimal characters. Atlas writes the checksum when you select a sourced pack.

## Disabled sections

The `disabled` object maps a pack name to the sections Atlas leaves out of the rendered guidance. It can appear at the root, in a scope entry and in a personal profile. Each name must be a pack that the same root, scope or profile selects.

Use `atlas rules disable` and `atlas rules enable` to edit this list and sync guidance. Name a section by its level-2 heading as the pack spells it. Atlas matches headings using Unicode canonical normalization and default case folding. It collapses Unicode whitespace, including nonbreaking spaces, and removes U+FEFF as a format character. Case folding merges forms such as `ß` and `ss`, but it keeps dotless `ı` apart from `i`. When a heading appears more than once in the pinned pack version, use an object with `heading` and a 1-based `occurrence`. One list cannot name the same heading both with and without an occurrence. Atlas writes each list in the order of the sections in the pinned version, with entries that match no section last.

Atlas writes `disabled` only when it lists at least one section, so earlier versions of Atlas can read a manifest without the field. The field requires version 0.3.1 of Atlas or later. Earlier versions reject a root or profile `disabled` with `Unsupported manifest field "disabled"`. They reject a scope's `disabled` because they allow only `packs` in a scope entry.

The lock still records the checksum of the whole pack, so turning a section off or on does not change `atlas.lock.json`.

## Source values

| Kind | Value |
| --- | --- |
| Local catalog | A path relative to the project root or selected home. For personal profiles, Atlas also accepts absolute local paths and can store them as relative routes. |
| GitHub catalog | An object with `repo` (an `owner/repo` name or HTTPS GitHub URL), `ref` (a full lowercase 40-character commit SHA) and an optional repository-relative `path`. |
| Split route | A schema 2 object with exactly two relative local paths, `guidance` and `skills`. Atlas uses this when upgrading a profile whose legacy paths resolved to different folders. |

`atlas source add` resolves a branch or tag before saving a source. In schema 2, a local route beginning with a `..` component resolves from the physical path of the project or selected home. Schema 1 can resolve personal guidance and skill routes differently when a symlink is in the home path. A command that writes a schema 1 manifest upgrades it while preserving those routes. If you re-register a split alias and an installed skill still uses it, Atlas keeps its skill route and updates the guidance route.

For projects with a legacy `.atlas/atlas.json`, move it to root `atlas.json` and run sync. If both files exist, reconcile their contents first.

## MCP servers

`mcp.servers` maps server names to stdio selections. Atlas 0.4 rejects manifests with schema 3. After you remove the last MCP selection, Atlas writes schema 2 again.

```json
{
  "schema": 3,
  "packs": {},
  "mcp": {
    "servers": {
      "tools": {
        "command": "node",
        "args": ["tools.js"],
        "env": ["TOOLS_TOKEN"],
        "hosts": ["claude"]
      }
    }
  }
}
```

| Field | Value |
| --- | --- |
| `command` | Required nonempty string naming the stdio executable. |
| `args` | Optional array of strings passed as separate arguments. |
| `env` | Optional array of environment variable names. Each name starts with a letter or underscore and contains only ASCII letters, digits and underscores. |
| `hosts` | Optional array of Atlas host IDs. If omitted, a project uses its top-level `hosts` list when present and all registered hosts otherwise. A personal profile uses its top-level `hosts` list or detects hosts. An empty array selects no hosts. |

Claude Code, Copilot CLI, Factory Droid and Muse Code support `env` in the scopes Atlas manages. Goose supports `env` and stores the variable names in `env_keys`. Amp, Antigravity, Cline CLI, Codex, Cursor, Devin Desktop, Gemini CLI, Junie, Kiro, OpenCode and Zed require selections without `env`. See the [MCP command reference](cli/mcp.md) for each host's supported scopes and configuration paths.

Server names start with an ASCII letter or digit. The remaining characters can include ASCII letters, digits, hyphens and underscores. Atlas rejects unknown fields. See [manage MCP servers](https://docs.mivern.ai/atlas/guides/mcp-servers) for supported hosts and examples.
