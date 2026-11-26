---
name: verify-change-evidence
description: Run or assess project checks and preserve their actual process status, scope, and evidence when output is long or an end-to-end artifact is needed.
---

# Verify the actual result

Apply `agent-workflow`'s verification policy. If a long log needs summarizing, capture it and preserve the checker's original exit status.

```sh
status=0
project-check > .check.log 2>&1 || status=$?
tail -n 20 .check.log
exit "$status"
```

Report the executed command, result and material omissions. A timeout, truncated run or failure before checks start needs its own explanation. Where an E2E artifact helps, record the fixture, command, revision and observed outcome. Share only evidence appropriate for the audience and keep sensitive data out of attached artifacts.
