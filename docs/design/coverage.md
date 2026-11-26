# Guidance coverage and examples

The packs carry the reusable rules from the Murmot, Mivern Code, Fabric, Prism, Embed and Axiom instruction files, with the owner's review decisions applied where sources disagreed. A project still keeps its own decisions in `AGENTS.md`. Review a migration by responsibility before deleting any text.

| Guidance | Correct home | Coverage today |
|---|---|---|
| Shared design, control flow, errors, readability, security and tests | `core` | Complete for the rules the six source projects share. Strict orchestration variants stay project-local. |
| Rich examples, expected failures and workflow steps | Skill resources | Worked references for React pagination, a Hono endpoint with Zod at the request and provider boundaries, Rails S3 uploads through Active Storage and a type-based React route. Procedures for facility selection, boundary validation, complexity review, verification evidence and dependency maintenance. |
| Language, framework and layout conventions | Language, framework and layout packs | TypeScript, Python, Rust, no_std, Rails, Sorbet, GraphQL, React, type-based React, component libraries, Hono services, portable libraries and ML experiments. Pack selection applies at the project root. Path-scoped routing remains open. |
| Architecture, workspace portability, data or telemetry policy and exact deployment commands | Authored project instructions | Preserve during adoption. A catalog rule cannot replace these decisions. |
| Delegation, review, verification reporting, handoff and Git hygiene | `agent-workflow` | Shared mechanics are complete. Commit and publication authority, review thresholds and model tables stay in the project contract or personal profile. User-scope instruction delivery remains open. |

Use two layers for new examples. Keep an actionable sentence in always-read guidance. Put the concrete implementation, counterexample and failure cases next to the skill so agents can read the detail when it matches their task. Preserve the old version when publishing richer skill resources.

The disposable Murmot pilot started at `1cd067a6`. It kept the authored `AGENTS.md`, appended a link and task cue, and retained the existing `CLAUDE.md` import. A fresh clone of the pilot's local config commit restored `remote-data-ownership` and its reference byte-for-byte to both project skill directories using `atlas sync --offline`. The dry run listed those installs without writing them. `atlas doctor --json` passed its guidance diagnostics. Skill loading by either host and its effect on an implementation remain unverified.

The Hono, Rails and type-based React references come from corrections recorded in the Murmot and Fabric histories. Each one shows the corrected design, the rejected design and the test cases that tell them apart. Neither host has been observed loading them in a fresh session yet.
