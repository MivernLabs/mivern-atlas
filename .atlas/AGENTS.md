<!-- atlas-generated: sha256=aed00a08ca2127d2f22afcac1df8b0ac4fd209bec2591ae468a7a3077481fb54 -->
# Atlas guidance

Generated from atlas.json. Put project-specific instructions in the root AGENTS.md.

<!-- core@1.0.0 -->

# Core engineering

House defaults for any language. A project's own `AGENTS.md` can replace a rule here by naming it and stating the replacement. The active task always bounds the work.

## Scope of a change

- Use the smallest complete change that fits the selected architecture. Cover the entrypoint, the decision, any effect and a meaningful failure. Expand after the first slice works and the next requirement needs it.
- Apply house rules to new and changed code. Do not start unrelated refactors, renames, dependency upgrades or formatting passes to bring the whole repository into line.
- Keep behavior-preserving refactoring separate from behavior changes. When preparatory refactoring is needed, check existing behavior first and then make the change.
- Fix the cause of a problem rather than layering a workaround over it. Treat a review finding as an example. Fix its cause and the other instances within the task's scope, and report instances outside it.
- Delete what an implemented change replaces: obsolete paths, fields, variants, tests and current documentation. Keep intentional migrations and historical decision records. A plan to replace something is not the change itself.
- Preserve supported public interfaces or follow their deprecation policy. Replace internal interfaces directly when every consumer can move in the same change. Check separately deployed callers, old browser sessions and persisted data before deciding consumers can move together.
- A scoped prototype may use fixtures at an explicit boundary and state what must change before shipping. Shipping feature paths use their real integrations and report anything blocked or unverified.

## Design and ownership

- Check what the project, platform and installed libraries already provide before adding a parallel mechanism. Prefer the standard library, then an existing dependency, then a small maintained dependency, then custom code with the reason recorded. When replacing a supported facility, name the requirement it cannot meet.
- Use an existing safeguard when it enforces the required guarantee. If it cannot, explain the gap and the smallest viable alternative, and ask before adopting a different mechanism or materially changing architecture or rollout.
- Give each domain rule, constant list and piece of runtime state one authoritative definition, and derive the rest from it. Do not keep a second copy refreshed by polling, duplicate lifecycle flags or parallel structures that can disagree. A durable projection needs an explicit synchronization contract.
- Code that looks similar but changes for different reasons need not share an abstraction.
- Extract around a coherent operation, decision or external boundary. Its interface should be simpler than what it hides. A service can have one caller.
- Avoid speculative factories, registries, plugin systems, generic engines and configuration knobs with no current consumer. Add an interface when a second real implementation or a real boundary exists.
- Pass domain objects rather than turning them into IDs only to look them up again. Stable IDs remain right for persistence, protocols and trust boundaries.
- Build derived views from existing state and services instead of reconstructing a whole runtime to produce a variant.
- Avoid flag-driven helpers. When shared code gathers caller-specific switches, split the distinct behavior.

**Do:** `const categories = ["news", "images"] as const` and derive the category type from it. **Avoid:** the same list repeated in a type, a validator and a menu.

## Functions and control flow

- Keep short guards and simple projections inline when they help explain the operation. Extract a distinct responsibility, a boundary or a substantial transformation, not a few lines merely to shorten a function.
- Separate decisions and transformations from I/O when that makes them easier to follow and test.
- Use guard clauses, early returns and early `continue` over deep nesting. Drop `else` after a terminating branch. Name a non-obvious condition before testing it.
- Prefer straightforward loops and named steps over clever chains, nested ternaries and dense boolean expressions.
- Use a named options object or keyword arguments instead of more than three positional parameters or several parameters of the same type. An interface whose shape is fixed elsewhere is exempt.
- Functions named like queries, such as `is*`, `has*` and getters, must not have side effects.
- Name helpers after a domain action or boundary. Avoid generic `utils` collections and forwarding wrappers that hide the order of execution.
- Pass dependencies explicitly. Avoid mutable global configuration. Do not start network, process or storage work during module import or class loading.

**Do:** `search({ query, limit, signal })`. **Avoid:** `search(query, 10, 0, true)`.

## Errors, effects and resources

- Decode unknown external data once at the boundary that owns it, and pass typed values inward. Do not re-check typed internal values or objects the code built itself. Keep genuine semantic constraints, such as ranges or URL safety, with their owner.
- When a validation or safety check moves, its new owner exists in the same change. Test the inputs the old check rejected.
- Handle a failure at the layer that can recover, translate or clean up. Follow the project's convention for returning typed failures or throwing ones the transport boundary maps.
- Catch only specific expected failures. Do not catch broadly and return empty data, retry blindly or swallow cancellation. A task or CLI boundary may catch broadly to report and clean up, then rethrows or exits with failure.
- Distinguish unsupported, unavailable, timeout, cancellation, rate limit, invalid input and a valid empty result. Never turn a failure into successful empty data. An optional feature may degrade only through an explicit contract with a diagnostic.
- Isolate failures between independent units without hiding them. Do not report combined success when a required unit failed.
- Preserve the original cause internally. Public errors use safe typed codes and summaries, never raw exception messages, credentials or unfiltered upstream payloads.
- Bound external work with deadlines and retry limits, and propagate cancellation through the owning scope. Release processes, streams, subscriptions and pending callbacks on completion, cancellation and shutdown. Observe every rejection and leave no detached work.
- Give a size or rate limit a reason, an owner, a threshold basis and a defined overflow result. Limit untrusted incoming input before exposure. Add a limit to a trusted upstream read after an observed failure, with a measured value.
- Distinguish absent, empty, zero and false. Do not let a truthiness default replace a valid configured value.

**Do:** return a typed `FilterNotAllowed` that the HTTP boundary maps to a status. **Avoid:** converting a rejected filter into an empty result list.

## Readability

- Code must not be dense. Separate the logical steps of a function, such as setup, guards, main work and result, with blank lines. Separate top-level declarations too.
- Compute meaningful values in named locals before building a returned object. Return a single call directly.
- Use one name per concept and distinct names for distinct concepts. Reuse the project's established terms. Parameter names describe what callers actually pass.
- Comments explain constraints, invariants, external quirks and tradeoffs. Do not restate names, narrate obvious steps, add decorative dividers, keep commented-out code or describe the code's history.

## Data, secrets and security

- Never commit credentials or put them in client code, public environment variables, logs, diagnostics, fixtures or examples. Browser bundles, HTML and hydration state are public.
- Use synthetic or sanitized fixtures and disposable state. Do not read or change live user data, personal provider homes, sessions or production content without explicit authorization.
- Treat uploaded files, archives and paths as untrusted. Reject path traversal and symlink escapes. A caller-supplied key or URL is not authorization: resolve it through an owner-scoped record.
- Callers do not choose upstream destinations, credentials or transport overrides. Do not forward visitor headers or cookies upstream.
- Do not expose administrative or debugging interfaces through convenience defaults.
- Record provenance and resolve licensing before reusing external code.

## Tests

- Test observable behavior and meaningful failure modes, not private helpers or a mirror of the implementation. Derive expected values from requirements or trusted fixtures. Add a regression test for each behavior bug fix.
- Use deterministic synthetic fixtures and inject clocks, transports, storage and randomness. Isolate filesystem writes and restore changed state. Tests terminate on their own with a defined result and need no live service or manual step.
- Cover the failure, cancellation, timeout, retry and cleanup paths a lifecycle change affects, and the interleavings it can produce. Test behavior at each selected limit.
- For libraries and APIs, use the smallest layer that reproduces the behavior. Start a user-facing web flow change with a failing end-to-end scenario and add focused tests for distinct edge cases.
- Before fixing a reported bug, reproduce it. If you cannot, say so and label the fix as proposed.
- Measure performance against a baseline in the same runtime when a change claims or risks a performance effect. Shape of code alone is not evidence of speed.
- Docs-only changes and small reversible edits need no invented tests.
