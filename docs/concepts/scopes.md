---
title: Project, personal and nested scopes
description: Decide where a set of rules applies and how Atlas renders each scope.
---

Project scope is the default. Atlas treats the current working directory as the project root. Run project commands from that directory. Project pins and authored rules travel with the repository.

A project can declare scopes for existing subdirectories. The root contains shared rules. A nested scope has its own pack selections and authored rules, plus its own `AGENTS.md` and Claude bridge. The root guidance lists scoped files so agents starting outside a scope can find them. Hosts decide which files to read as an agent moves through a repository.

User scope applies across projects. Its pins live in the personal profile and its generated output goes to host user directories. Atlas manages the project and personal pins independently. Hosts decide how to combine instructions from their user and project files.

Use [scoped guidance in a monorepo](https://docs.mivern.ai/atlas/guides/monorepo) for stack-specific paths or [a personal profile](https://docs.mivern.ai/atlas/getting-started/personal-profile) for your preferences.
