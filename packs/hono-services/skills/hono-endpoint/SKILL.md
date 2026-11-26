---
name: hono-endpoint
description: Add or review a Hono endpoint, its request and response schemas, the service it calls, or an adapter that decodes upstream provider JSON.
---

# Validate once, then pass typed values

Trace the endpoint from where the app mounts it to the service and any adapter it uses. Give each unknown input one owner. The route decodes the request, an adapter decodes upstream JSON, and the code between them trusts the resulting types. A service receives domain values and explicit capabilities, never the Hono context.

Read [validated-endpoint.md](references/validated-endpoint.md) before adding an endpoint, a request or response schema, or a provider adapter. It shows where each check belongs and which checks to leave out. Use the project's installed validator, body reader, error shape and contract module. The reference does not replace them.

When moving or removing a check, name its new owner in the same change. Exercise invalid input at the boundary and confirm it is rejected before any effect.
