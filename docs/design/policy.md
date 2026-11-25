# Reviewed policy decisions

Shared guidance is a starting point that a project can select. Language rules, architecture profiles, workflow procedures and project decisions belong to their own modules. Label house conventions as opinions and keep official upstream guidance attributed. Where selections conflict, identify the named rule and replacement. A different file order alone cannot explain which instruction to follow.

| Decision | Apply it this way |
|---|---|
| Reuse first | Check the existing framework or installed capability. Compare alternatives when investigating, designing or explaining a material architectural choice. |
| Orchestration | Keep short guards and simple mappings inline. Give substantial transformations and domain rules a clear owner. |
| Validation | Decode unknown external data at its boundary. Pass normalized values inward and follow the project's convention for returning or throwing expected failures. Use a schema as the source of truth when it removes duplicate response types and mappers. |
| Verification | Preserve the original exit status and output before summarizing. Use the smallest meaningful check layer for libraries and APIs. Begin user-facing web flows with a failing end-to-end scenario. |
| Scope expansion | Reuse an existing safeguard if it does the job. Explain the gap before a new mechanism materially changes architecture or rollout. |
| Compatibility | Preserve supported public contracts or follow their transition policy. Replace internal interfaces directly when their consumers can move together. |
| Prototypes | A scoped prototype may use fixtures explicitly. Shipping work uses the real integration and reports blocked behavior. |
| UI clarity | Put actionable labels, constraints and errors near the control. Remove copy that repeats the action. |
| Skill selection | Use a relevant skill through the project's selected tools. A sample cache library does not authorize a second query client. |

## Examples

**Do:** keep pagination in the existing infinite query, call its next-page operation, and derive rows from its result. **Avoid:** adding a parallel effect that fetches and appends the same page into another store.

**Do:** return a small explicit mapping from trusted values, or use the project's existing response schema if it owns the public shape. **Avoid:** maintaining a schema, a separate duplicate response type and a forwarding projection with no additional responsibility.

**Do:** use the configured upload service for transfer and handle authorization at the application boundary. Treat ordinary framework buffering and bounded transfer/checksum handling according to the deployment's actual requirements. **Avoid:** assuming all local buffering is forbidden or building a second storage adapter without identifying the missing capability.
