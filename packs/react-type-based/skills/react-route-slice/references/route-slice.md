# One list route across the type-based layout

## Find the seams before editing

1. Find how the router declares routes and reads search params. A route declaration should name the page, not contain its UI.
2. Find the selected query library and its client module. That module is the only place for transport details such as a custom `fetch`, CSRF or auth links.
3. List what the page needs: data, polling, user actions, and states for initial loading, background refresh, failure and signed-out.
4. Find existing components for the list, status and empty states before adding new ones.

## Do

This illustration uses Apollo and a router that passes typed search params. The same split applies to TanStack Query with query options in `lib/`.

```text
router.tsx                     route → RunsPage, plus search-param parsing
pages/runs/runs-page.tsx       composition and small display decisions
hooks/runs/use-run-list.ts     query, polling, paging and actions for this page
lib/graphql/documents.ts       runsQuery and other operation documents
lib/run-filters.ts             pure filter parsing and labels
components/runs/run-table.tsx  renders rows it receives
components/status-badge.tsx    shared primitive
```

```ts
// hooks/runs/use-run-list.ts — owns the data lifecycle for this page
export function useRunList(scope: RunListScope, after: string | null) {
  const active = scope.view === "active"
  const { data, previousData, error, loading, refetch } = useQuery(runsQuery, {
    variables: { ...toRunVariables(scope), after },
    notifyOnNetworkStatusChange: true,
    pollInterval: active ? 3000 : 0,
    skipPollAttempt: () => document.hidden,
  })
  const page = (data ?? previousData)?.runs
  return {
    page,
    error,
    initialLoading: loading && page === undefined,
    refreshing: loading && page !== undefined,
    refresh: () => void refetch(),
  }
}
```

```tsx
// pages/runs/runs-page.tsx — composes; does not fetch
export function RunsPage(props: RunsRouteProps) {
  const { identityKey, scope, after } = props
  const queryScope = JSON.stringify([identityKey, toRunVariables(scope), after])
  return <ScopedRunsPage key={queryScope} {...props} />
}

function ScopedRunsPage({ scope, after }: RunsRouteProps) {
  const runs = useRunList(scope, after)
  if (runs.initialLoading) return <RunTableSkeleton />
  if (runs.error && !runs.page) return <LoadError onRetry={runs.refresh} />
  return (
    <>
      <RunFilters scope={scope} />
      {runs.error && <LoadError onRetry={runs.refresh} />}
      <RunTable rows={runs.page?.nodes ?? []} refreshing={runs.refreshing} />
      {runs.page?.pageInfo.hasNextPage && <NextPageLink after={runs.page.pageInfo.endCursor} />}
    </>
  )
}
```

The keyed page resets Apollo hook state when identity or query variables change, before it can reuse `previousData`. Use plain query variables in a stable order for the key. The example assumes an immutable identity key for the active session. On identity change, the auth boundary clears the private client cache before mounting the next private session. In the same scope, keep the last page visible during refresh and show a retryable error if the refresh fails. The library owns the polling interval and hidden-tab skip.

## Avoid

```ts
// hooks/runs/use-runs-query.ts — forwards the library call and adds no behavior
export const useRunsQuery = (variables: RunsVariables) => useQuery(runsQuery, { variables })
```

```ts
// hooks/use-resource.ts — a second lifecycle over the selected client
const [data, setData] = useState<Runs>()
const [loading, setLoading] = useState(true)
useEffect(() => {
  const timer = setInterval(() => {
    void client.query({ query: runsQuery, variables }).then((r) => setData(r.data))
  }, 3000)
  return () => clearInterval(timer)
}, [variables])
```

The second example still uses the selected client, so a rule that only bans `fetch` would not catch it. It duplicates caching, polling, cancellation and error state outside the library.

Also avoid:

- `features/runs/` holding its own `components/` and `hooks/` beside the top-level directories.
- A 300-line page that mixes transport, state and markup, or a router file containing inline UI.
- Replacing the client or remounting private views on focus or visibility. When identity changes, clear private caches deliberately instead.

Use the `remote-data-ownership` skill for browser event subscriptions and server-data invalidation.

## Verification scenarios

- Render the page with a pending first response. Expect the skeleton, then rows.
- Trigger a background refresh. Expect existing rows to stay visible with a refresh indicator.
- Fail the initial load and then fail a poll after a successful load. Expect retry in both cases and keep same-scope rows visible after the failed poll.
- Hide the tab while viewing active runs. Expect polling to pause and resume without a remount.
- Change filters, cursor or identity while prior rows are visible. Expect the old rows to clear before the new scope resolves.

Component tests cover rendering by state. Focus, visibility and identity changes need a real browser before you report them as verified. [Apollo polling](https://www.apollographql.com/docs/react/data/queries#polling), [TanStack Query options](https://tanstack.com/query/v5/docs/framework/react/guides/query-options).
