---
name: remote-data-ownership
description: Implement or review React server-data queries, mutations, pagination or polling through the project's existing query client.
---

# Give request lifecycle one owner

1. Identify the selected query client. Trace keys, fetchers, cache and invalidation. Apply examples through the selected stack.
2. Give the library request status, deduplication, caching, mutations, pagination and polling. Map filters and identity to its keys or variables. Keep transient UI state local and derive display rows from the query result.
3. Keep explicit user refresh on the library action and browser subscriptions with their existing owners. A browser event effect can call a library action. For changes to other server data, invalidate or refetch from the mutation or subscription that changed it, or include the changing value in the query key. An effect watching one query to refetch another creates a second lifecycle. A query with `enabled: false` can wait for a user action while the library still owns its cache and status. Look for copied request state, permanent page accumulators and timers that duplicate library features.
4. Exercise affected loading, refresh, key and identity changes, cancellation, errors and continuation. For a mutation, confirm that a successful write invalidates or updates the affected library cache entries and the view reflects the change. Confirm that a failed write surfaces as a failure. Review lifecycle ownership even when import checks pass.

If the client module is the designated transport boundary, consider lint restrictions on raw `fetch` and imperative `.query(` and `.mutate(` calls on the selected client outside that module. Keep supported library hooks available. Review behavior as well as imports.

For a pagination change, read [pagination.md](references/pagination.md). It illustrates one owner for request keys, cancellation, continuation, rendering and regression evidence. Use the host project's actual helpers and test runner.

Use core to choose the test layer. Test cursor advancement at the API when it returns the wrong page. Exercise **Load more** in a browser when the app sends the wrong cursor or appends duplicates. Use both when both contracts change.
