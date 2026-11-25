---
name: review-engineering-complexity
description: Evaluate a proposed implementation or diff for redundant layers, speculative abstraction, duplicate ownership, or reinvention of supported facilities.
---

# Review engineering complexity

Read the task, selected architecture and affected callers. Review the change through the real entrypoint and check which part owns validation, errors, effects, cleanup or compatibility.

For each finding, cite the affected code, the duplicated or unstated responsibility, and an existing facility or focused change that can address it. Verify that the alternative preserves required behavior, including important failure paths. A shorter diff alone is insufficient evidence. A single-caller service can still define a legitimate responsibility.

Prioritize demonstrated duplicate lifecycles, avoidable facilities and abstractions with no current consumer. Treat accepted limitations according to their stated contract and upgrade trigger. Keep the review in the requested scope and report relevant verification gaps.
