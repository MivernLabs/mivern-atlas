---
name: dependency-maintenance
description: Add, upgrade or audit project dependencies, respond to a security advisory, or run a scheduled dependency freshness review.
---

# Maintain dependencies deliberately

1. **Use the pinned toolchain.** Install through the project's version manager and its frozen-lockfile workflow. Do not change pins to match a global installation or add a competing lockfile. External version examples are not project pins.
2. **Admit a dependency for a real consumer.** Check the standard library and existing dependencies first. Add a package, script or export only for an actual, authorized consumer, and record its purpose. Do not upgrade unrelated dependencies incidentally.
3. **Keep maintenance separate.** Run freshness and advisory reviews as their own task, on the project's schedule and before releases. Cover production, development, optional, build and transitive dependencies. An instruction to review weekly does not create automation. Check whether automation exists before claiming it.
4. **Respect release age.** For an ordinary newly selected release, require at least seven days since publication, using the package manager's native controls. Check each artifact timestamp where supported. Investigate missing metadata and record any enforcement limit. Preserve approved frozen installs.
5. **Prioritize security fixes.** An urgent advisory can skip the age delay. Record the advisory, the affected and fixed versions, and a narrowly scoped override. Remove the override when it is no longer needed. Never add a permanent blanket exemption.
6. **Upgrade coherently.** Move related packages together through native resolution. Target current compatible stable releases, including majors. Read upstream migration notes and honor documented compatibility holds. Preserve runtime pins unless the task includes upgrading them. Regenerate lockfiles and generated types. Never weaken checks or force incompatible peers to get a pass.
7. **Check the changed dependencies.** Include affected advisory scans and image tests. Apply the verification policy in `agent-workflow`.
8. **Record the result.** Report the date, the versions changed, the verification run and each deferred version with its reason. An inventory is not evidence that an upgrade was installed, tested or deployed.

For example, a weekly review finds a patch release published two days ago and a security fix published yesterday. Defer the patch until it reaches seven days. Apply the security fix now with a scoped override that names the advisory, and record both decisions.
