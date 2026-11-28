---
title: Hosts and discovery
description: See how Atlas finds coding-agent hosts and chooses where to publish rules and skills.
---

A host is an agent application or CLI that reads instructions or discovers skills. Atlas recognizes hosts from registered executables on `PATH` or host-specific directories in the selected home. Run `atlas hosts` for detection and project destinations. Run `atlas hosts --scope user` for detection and default personal skill destinations.

Atlas writes shared project guidance regardless of host detection. For personal guidance it uses `hosts` in the profile manifest when present. Otherwise it detects hosts at sync time. An empty `hosts` array selects none. Cursor and Muse Code have skill destinations but no Atlas-managed personal instruction target.

Atlas places files where hosts can discover them. Discovery depends on each host's configuration. For example, Claude Code uses an import and Gemini CLI needs to be configured to read project `AGENTS.md`. Use the [host matrix](https://docs.mivern.ai/reference/hosts) for setup and path details.
