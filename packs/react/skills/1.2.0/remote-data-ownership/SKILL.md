---
name: remote-data-ownership
description: Implement or review React server-data queries, mutations, pagination or polling through the project's existing query client.
---

# Give request lifecycle one owner

Find the selected query client and trace keys, fetchers, cache and invalidation. Keep the lifecycle in that client. Apply examples through the selected stack. Keep transient UI state close to its owner and derive displayed data from the query result.

For a pagination change, read [pagination.md](references/pagination.md). It illustrates one owner for request keys, cancellation, continuation, rendering and regression evidence. Use the host project's actual helpers and test runner.

For a user-facing flow, start with a failing end-to-end scenario where the project provides the necessary harness. When it lacks that harness, report the gap and use the closest meaningful existing verification. Exercise the changed behavior, including retry or stale responses when relevant.
