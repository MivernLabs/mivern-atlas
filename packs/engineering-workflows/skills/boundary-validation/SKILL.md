---
name: boundary-validation
description: Map trust boundaries, choose where to decode unknown input, and review validation moves or duplicate runtime schemas.
---

# Validate at trust boundaries

1. Trace each unknown source to the boundary that accepts it, such as an HTTP handler, provider adapter or externally populated queue consumer. Identify what the existing parser already guarantees.
2. Decode with the project's selected mechanism. Normalize into the type used by the operation. Keep semantic constraints with the layer that owns the decision. Track byte or resource limits separately from value shape.
3. Follow the resulting typed value through the internal call chain. Keep any later check that guards new external input or a distinct invariant. A response assembled from trusted fields can ordinarily be projected without another copy of the input schema.
4. When moving a check, exercise invalid external input and confirm the new owner rejects it before effects. Verify one valid path and any changed failure or cancellation behavior. Apply the verification policy in `agent-workflow`.

For example, a provider adapter decodes provider JSON into a typed result, and a service applies product admission rules to that result. The service can use the decoded shape directly. The distinction matters when changing validation so a rejected value does not accidentally become accepted.

## Workloads and upstream access

- Minimize credentials exposed to untrusted workloads. Run them as non-root where feasible and document the isolation limits.
- Treat uploads, archives and paths as untrusted. Reject path traversal, symlink escapes, unsafe extraction, invalid mount or output paths and unbounded resource or cost settings. Apply core's native-first limits to bundles.
- Resolve caller-supplied keys and URLs through owner-scoped records before access. Keep upstream destinations and credentials under application control. Never forward visitor headers or cookies upstream.
- Verify the licence against the source before reusing external code. Historical package metadata alone does not settle it.
