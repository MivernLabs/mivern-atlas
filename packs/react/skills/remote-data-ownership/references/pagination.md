# Keep the next page in the existing query

## Find the ownership seam before editing

1. Identify which query owns the current result set and how the active query, category and other filters become its key.
2. Locate the continuation contract. An absent cursor means the query cannot request another page. Keep provider-specific cursor interpretation at its existing boundary.
3. Trace which control requests another page and what a failed request, a repeated click, and a filter change should do.
4. Start with the smallest scenario that fails for the changed behavior. Keep the project's selected query client and helpers.

## Do

For a TanStack Query project, the query defines the request and continuation. This is an illustration. Use the installed library, actual client and types in the target project.

```tsx
const firstPage: { cursor?: string } = {}

const search = useInfiniteQuery({
  queryKey: ["search", filters],
  initialPageParam: firstPage,
  queryFn: ({ pageParam, signal }) =>
    searchClient.page({ filters, ...pageParam, signal }),
  getNextPageParam: (page) =>
    page.nextCursor == null ? undefined : { cursor: page.nextCursor },
})

const rows = search.data?.pages.flatMap((page) => page.items) ?? []

return (
  <>
    <Results rows={rows} />
    <button
      disabled={!search.hasNextPage || search.isFetching}
      onClick={() => void search.fetchNextPage({ cancelRefetch: false })}
    >
      Load more
    </button>
  </>
)
```

Let query options own keys and continuation when the project already has that module. Keep typed cursor handling, deduplication rules and failure messages where the host project chose to put them. Keep previously loaded rows visible if that is the selected behavior on a next-page failure.

## Avoid

```tsx
const [allResults, setAllResults] = useState<Result[]>([])

useEffect(() => {
  if (!nextCursor) return
  void searchClient.page({ filters, cursor: nextCursor }).then((page) => {
    setAllResults((previous) => [...previous, ...page.items])
  })
}, [filters, nextCursor])
```

This effect takes over pagination and rendered rows and handles stale responses itself. Keep disabled queries where their enabled state represents a real prerequisite. When a browser subscription or UI-only observer needs a query action, use the action the library provides and document the interaction.

## Verification scenarios

- Use synthetic first and second pages. Click **Load more**, assert the request uses the returned cursor, then verify rows appear once in order.
- Leave the second page pending and repeat the action. Verify the behavior promised by the project, such as one in-flight continuation.
- Change a filter with the old continuation pending. Verify late results cannot join the new view and the transport receives cancellation where supported.
- Return a next-page failure. Verify the user can retry without losing the first page or duplicating rows.

Select the scenarios affected by the change. An observer or query test can verify a request and cache contract. Browser evidence is needed to establish that the actual user interaction triggers it.

Consult the v5 API for page parameters and repeated calls. Verify that the existing transport consumes the cancellation signal. [TanStack infinite query reference](https://tanstack.com/query/v5/docs/framework/react/reference/useInfiniteQuery), [TanStack cancellation guide](https://tanstack.com/query/v5/docs/framework/react/guides/query-cancellation).
