---
name: review-engineering-complexity
description: Evaluate a proposed implementation or diff for redundant layers, speculative abstraction, duplicate ownership, or reinvention of supported facilities.
---

# Review engineering complexity

Read the task, selected architecture and affected callers. Review the change through the real entrypoint and check whether the selected facility owns each responsibility and whether its behavior is correct. For findings in hand-written lifecycle code, check whether that code should exist before recommending a fix. Trace validation, errors, effects, cleanup and compatibility to their owners.

For each finding, cite the affected code, the duplicated or unstated responsibility, and an existing facility or focused change that can address it. Verify that the alternative preserves required behavior, including important failure paths. A shorter diff alone is insufficient evidence. A single-caller service can still define a legitimate responsibility.

Treat a review finding as an example of a pattern. Look for the cause and every instance. Prioritize demonstrated duplicate lifecycles, avoidable facilities and abstractions with no current consumer. Treat accepted limitations according to their stated contract and upgrade trigger. Keep the review in the requested scope and report relevant verification gaps.
