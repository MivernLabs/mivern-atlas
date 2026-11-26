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
export function RunsPage({ scope, after }: RunsRouteProps) {
  const runs = useRunList(scope, after)
  if (runs.initialLoading) return <RunTableSkeleton />
  if (runs.error && !runs.page) return <LoadError onRetry={runs.refresh} />
  return (
    <>
      <RunFilters scope={scope} />
      <RunTable rows={runs.page?.nodes ?? []} refreshing={runs.refreshing} />
      {runs.page?.pageInfo.hasNextPage && <NextPageLink after={runs.page.pageInfo.endCursor} />}
    </>
  )
}
```

The hook keeps the last page visible during a background refresh, so polling does not blank the table. Polling uses the library's own interval and hidden-tab skip. An effect is not needed for either.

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

An effect may subscribe to a browser event and invalidate or refetch through the library. It must not become a second data layer.

## Verification scenarios

- Render the page with a pending first response. Expect the skeleton, then rows.
- Trigger a background refresh. Expect existing rows to stay visible with a refresh indicator.
- Return a failure with and without previous data. Expect a retryable error, and keep earlier rows when they exist.
- Hide the tab while viewing active runs. Expect polling to pause and resume without a remount.
- Change identity. Expect private rows to clear before the next account's data appears.

Component tests cover rendering by state. Focus, visibility and identity changes need a real browser before you report them as verified. [Apollo polling](https://www.apollographql.com/docs/react/data/queries#polling), [TanStack Query options](https://tanstack.com/query/v5/docs/framework/react/guides/query-options).
