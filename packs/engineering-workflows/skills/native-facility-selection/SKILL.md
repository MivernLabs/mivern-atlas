---
name: native-facility-selection
description: Choose between an existing implementation, supported platform or framework facility, dependency, and custom code when a change introduces or replaces a capability.
---

# Select a facility

1. Trace the normal entrypoint through its actual owner and affected callers. List the requirements that determine the choice, such as supported runtime, authorization, cancellation or recovery.
2. Check the project's accepted decisions and installed package APIs first. Reuse a capability that meets the requirements. In investigation or design, compare the plausible project, platform and custom options when that comparison helps explain the choice. Use documentation or source that matches the selected version.
3. Check the fit through the complete path. A framework may already provide transfer, routing or request lifecycle while the application still owns validation, authorization or a product decision. Name the remaining responsibility before introducing a wrapper.
4. Choose the smallest implementation that meets the listed requirements. For a material departure from the selected stack or design, state the missing capability and the impact of changing ownership before making that choice.

For example, an app can use its configured storage service for object transfer while keeping upload authorization in the application. A custom adapter needs a missing responsibility that the selected framework service actually cannot supply.

For a replacement safeguard or speculative protection, show the concrete failure, evidence, likelihood, existing protection, added cost and smallest option. Fix routine corrections within the approved scope.
