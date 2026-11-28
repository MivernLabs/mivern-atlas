---
title: Check guidance in CI
description: Fail a build when pins, generated instructions or recorded skills need attention.
---

Install the Atlas release your project uses and run doctor from the checkout root. Keep the manifest, lock, generated guidance and any skill selection files in version control.

```sh
atlas doctor --json
```

Doctor writes a diagnostic array on stdout and exits with status 1 if any result fails. Warnings and information keep a successful exit status. A workflow can check the JSON `level` field for a stricter policy. See [exit codes](https://docs.mivern.ai/reference/exit-codes).

Doctor checks pinned GitHub guidance against verified cached content. If a clean runner has a cold cache or must restore copies of selected skills, run an online sync first. Provide read access for private sources and check for changes to tracked files before accepting doctor output.

```sh
atlas sync
git diff --exit-code HEAD
atlas doctor
```

The diff checks tracked paths. If your workflow requires generated files to be committed, also inspect `git status --short` for new files. Keep the direct doctor check for projects that can validate from checkout state.
