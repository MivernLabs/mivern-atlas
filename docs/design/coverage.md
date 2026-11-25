# Guidance coverage and examples

The starter packs are summaries of reviewed intent. They still need concrete examples and stronger coverage. An agent receiving only core and React cannot reconstruct a project's original instruction document. Review a migration by responsibility before replacing any text.

| Guidance | Correct home | Coverage today |
|---|---|---|
| Shared simplicity, clear ownership, compatibility and basic test selection | Core instructions | Short defaults |
| Rich examples, expected failures and workflow steps | Skill resources and opt-in examples | Worked React pagination reference and four house engineering procedures. The procedures still need worked examples for Hono endpoints, Zod at an external boundary and Rails S3 uploads. |
| Stack-specific constraints and folder structure | Selected language and architecture packs | Optional summaries. Pack selection currently applies at the project root. Path-scoped pack routing remains open. |
| Architecture, workspace portability, data or telemetry policy and exact deployment commands | Authored project instructions | Preserve during adoption. A catalog rule cannot replace these decisions. |
| Model routing, approved automation, attribution, Git permissions and release workflow | Project contract and personal defaults | Design captured. Effective personal instruction delivery remains open. |

Use two layers for new examples. Keep an actionable sentence in always-read guidance. Put the concrete implementation, counterexample and failure cases next to the skill so agents can read the detail when it matches their task. Preserve the old version when publishing richer skill resources.

The disposable Murmot pilot started at `1cd067a6`. It kept the authored `AGENTS.md`, appended a link and task cue, and retained the existing `CLAUDE.md` import. A fresh clone of the pilot's local config commit restored `remote-data-ownership` and its reference byte-for-byte to both project skill directories using `atlas sync --offline`. The dry run listed those installs without writing them. `atlas doctor --json` passed its guidance diagnostics. Skill loading by either host and its effect on an implementation remain unverified.
