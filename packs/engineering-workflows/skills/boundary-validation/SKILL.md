---
name: boundary-validation
description: Map trust boundaries, choose where to decode unknown input, and review validation moves or duplicate runtime schemas.
---

# Validate at trust boundaries

1. Trace each unknown source to the boundary that accepts it, such as an HTTP handler, provider adapter or externally populated queue consumer. Identify what the existing parser already guarantees.
2. Decode with the project's selected mechanism. Normalize into the type used by the operation. Keep semantic constraints with the layer that owns the decision. Track byte or resource limits separately from value shape.
3. Follow the resulting typed value through the internal call chain. Keep any later check that guards new external input or a distinct invariant. A response assembled from trusted fields can ordinarily be projected without another copy of the input schema.
4. When moving a check, exercise invalid external input and confirm the new owner rejects it before effects. Verify one valid path and any changed failure or cancellation behavior. Use the project's actual required checks.

For example, a provider adapter decodes provider JSON into a typed result, and a service applies product admission rules to that result. The service can use the decoded shape directly. The distinction matters when changing validation so a rejected value does not accidentally become accepted.
