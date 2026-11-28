---
title: Rules and generated guidance
description: See which files Atlas reads, what it renders and where to edit rules.
---

Rules are Markdown instructions in local rule files and pack resources. Atlas renders the immediate rule files in filename order by character code, then the selected packs in manifest order. Its generated preamble tells the agent to follow the local rules where they conflict with a pack. Atlas includes both pieces of text and leaves interpretation to the agent.

The managed region begins with an `atlas:begin` comment containing a SHA-256 checksum and ends with an `atlas:end` comment. Atlas verifies the region before replacing it. The checksum normalizes line endings to LF. Atlas preserves the bytes outside the markers.

Edit rules in `.atlas/rules/`, `.atlas/scopes/<path>/` or `~/.atlas/rules/`. Use `atlas sync` in the corresponding scope to refresh generated output. If a managed block was edited, move those changes into the authored rules and run sync. Sync accepts the block once the rules render the same text. See the [recovery steps](https://docs.mivern.ai/atlas/guides/recovery) for edits the rules cannot reproduce.

Projects use root and scoped `AGENTS.md` files with Claude import files. Personal profiles use [host-specific destinations](https://docs.mivern.ai/atlas/reference/hosts). Cline's personal `atlas.md` is reserved for Atlas. Put your own Cline text in a separate rule file.
