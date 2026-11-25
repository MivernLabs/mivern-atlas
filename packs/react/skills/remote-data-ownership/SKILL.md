---
name: remote-data-ownership
description: Implement or review React server-data queries, mutations, pagination or polling through the project's existing query client.
---

# Give request lifecycle one owner

Find the selected query client and trace how the project defines query keys, fetchers, cache and invalidation. Keep the lifecycle in that client. Apply examples through the selected stack, such as TanStack Query or Apollo.

Keep filters and other interaction state near the view or hook that owns them. Derive display rows from the query result. Use the existing query for pagination and polling. A separate effect, timer or manual accumulator that manages the same data creates a second request lifecycle.

When changing a user-facing web flow, start with a failing end-to-end scenario. Exercise the behavior that changes, such as requesting the next page, switching filters, refreshing after a mutation or recovering from an error. Follow the project's required checks.
