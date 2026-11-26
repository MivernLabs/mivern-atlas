# One endpoint, one owner per unknown input

## Find the seams before editing

1. Locate the module that mounts the routes and the existing request reader. Note what it already enforces, such as content type, body size, JSON decoding and the error response format.
2. Locate the contract module, if the project shares request and response schemas with a client. Reuse it rather than declaring a parallel interface.
3. Name the operation the endpoint performs and the capabilities it needs, such as a store, clock or provider client. That operation is the service boundary. A route that only projects a stored value may keep it inline.
4. For each upstream call, find the adapter that turns its response into a typed result. That adapter is the second trust boundary.

## Do

This illustration uses Zod with `@hono/zod-validator`. When the project already has a body reader that enforces limits and maps errors, use that reader with the same schema instead.

```ts
// contracts/projects.ts — shared with the client when the project has one
export const createProjectRequest = z.object({
  name: z.string().trim().min(1).max(80),
  visibility: z.enum(["private", "team"]),
})

export const projectResponse = z.object({
  id: z.string(),
  name: z.string(),
  visibility: z.enum(["private", "team"]),
})
export type ProjectResponse = z.output<typeof projectResponse>
```

```ts
// routes/projects.ts — owns HTTP decoding, authentication and status mapping
export const projects = new Hono<AppEnv>().post(
  "/",
  zValidator("json", createProjectRequest),
  async (c) => {
    const result = await createProject(
      { projects: c.var.projects, clock: c.var.clock },
      { ownerId: c.var.user.id, ...c.req.valid("json") },
    )
    if (result.kind === "name-taken") return c.json({ error: "name_taken" }, 409)

    const { id, name, visibility } = result.project
    return c.json({ id, name, visibility } satisfies ProjectResponse, 201)
  },
)
```

```ts
// services/create-project.ts — receives typed values and explicit capabilities
export async function createProject(
  deps: { projects: ProjectStore; clock: Clock },
  input: { ownerId: UserId; name: string; visibility: Visibility },
): Promise<{ kind: "created"; project: Project } | { kind: "name-taken" }> {
  // Uniqueness across concurrent requests belongs to a store constraint.
  return deps.projects.insert({ ...input, createdAt: deps.clock.now() })
}
```

The response type comes from the shared schema, and `satisfies` checks the projection at compile time. The server does not parse its own response, because every field comes from a typed value.

```ts
// providers/catalog.ts — upstream JSON is unknown until the adapter decodes it once
const catalogPage = z.object({
  items: z.array(z.object({ id: z.string(), title: z.string(), url: z.string() })),
  next: z.string().nullable(),
})

export async function fetchCatalogPage(client: CatalogClient, cursor: string | null, signal: AbortSignal) {
  const parsed = catalogPage.safeParse(await client.getJson({ cursor }, signal))
  if (!parsed.success) throw new ProviderFailure("invalid-response")
  return parsed.data
}
```

Semantic admission is a separate decision from shape. If a URL is placed in a link, keep one HTTP(S) check at the adapter or at the service that admits results. It must stay in place when the shape check moves.

## Avoid

```ts
app.post("/projects", async (c) => {
  const body = await c.req.json()
  return c.json(await createProject(c, body)) // the service now depends on HTTP
})

export async function createProject(c: Context, body: unknown) {
  const input = createProjectRequest.parse(body)        // a second request owner
  if (typeof input.name !== "string") throw new Error() // re-checks a typed value
  ...
}

interface ProjectDto { id: string; name: string; visibility: string } // drifts from the schema
const toProjectDto = (p: Project): ProjectDto => ({ id: p.id, name: p.name, visibility: p.visibility })
```

Also avoid running a schema over a value the code built itself. An HTML parser that extracts a title and URL and computes `rank` from a loop index already knows each field's type. Check for empty extracted fields with a plain condition and return the typed row. A schema there repeats facts that construction established.

Add a byte limit to an upstream read only after an observed failure, with a measured threshold and a named overflow result. Keep request-body limits on the incoming API separate. They protect against untrusted clients and belong to the request reader or to Hono's `bodyLimit` when that meets the project's contract.

## Verification scenarios

- Send a malformed body, a missing field and an oversized field. Expect the project's validation status and error shape, with no service call or store write.
- Send a valid request. Check the status, the projected fields, and that nothing outside the projection is returned.
- Return a name conflict from the store. Expect the mapped status rather than a generic error.
- Feed the adapter a malformed upstream payload and a payload with a non-HTTP URL. Expect a provider failure for the first and rejection of the second, without failing unrelated results.

Exercise the route through the app's request entrypoint, such as `app.request()`, rather than calling the handler directly. Run the project's required checks. [Hono validation guide](https://hono.dev/docs/guides/validation), [Hono body limit middleware](https://hono.dev/docs/middleware/builtin/body-limit).
