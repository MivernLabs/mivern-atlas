---
title: Hosts and discovery
description: See how Atlas finds coding-agent hosts and chooses where to publish rules and skills.
---

A host is an agent application or CLI that reads instructions or discovers skills. Atlas recognizes hosts from registered executables on `PATH` or host-specific directories in the selected home. Run `atlas hosts` for detection and project destinations. Run `atlas hosts --scope user` for detection and the personal targets Atlas uses.

Atlas writes shared project guidance regardless of host detection. For personal guidance it uses `hosts` in the profile manifest when present. Otherwise it detects hosts at sync time. An empty `hosts` array selects none. Cursor and Muse Code have skill destinations but no Atlas-managed personal instruction target.

## Choose personal targets

`atlas hosts --scope user` reports detection and selection separately. When the profile's `hosts` array is set, the listing marks those hosts as selected and shows their skill destinations, even when Atlas does not detect them. A detected host outside the array shows no skill destination. Without the array, the detected hosts are selected. In project mode the listing shows `AGENTS.md` for Gemini CLI, the file Atlas renders. Atlas leaves project `GEMINI.md` to you.

The default home comes from the operating system. Use `--home <dir>` with `--scope user` to try settings in another directory. Codex and Copilot have home overrides. See [environment variables](https://docs.mivern.ai/atlas/reference/environment) for how Atlas handles them.

## Choose skill destinations

Atlas selects the fewest eligible skill directories that cover the chosen hosts. Hosts can share a directory. For example, Codex and Gemini CLI both discover project skills under `.agents/skills/`. Project installation selects all supported hosts by default. Personal installation without `--host` uses the profile's `hosts` array or detects hosts if the field is absent.

Atlas places files where hosts can discover them. Discovery depends on each host's configuration. For example, Claude Code uses an import and Gemini CLI needs to be configured to read project `AGENTS.md`. Use the [host matrix](https://docs.mivern.ai/atlas/reference/hosts) for setup and path details.
