---
name: verify-change-evidence
description: Run or assess project checks and preserve their actual process status, scope, and evidence when output is long or an end-to-end artifact is needed.
---

# Verify the actual result

Use the project's required checks and identify the scenario each check covers. Run each checker directly or capture its complete output and original exit status. Filter or summarize the captured output after the check finishes. Avoid piping live checker output to a display filter, including with `pipefail` enabled.

Report the executed command, result and material omissions. A timeout, truncated run or failure before checks start needs its own explanation. Where an E2E artifact helps, record the fixture, command, revision and observed outcome. Share only evidence appropriate for the audience and keep sensitive data out of attached artifacts.
