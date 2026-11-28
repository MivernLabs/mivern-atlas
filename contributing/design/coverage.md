# Guidance coverage and examples

The packs carry the reusable rules from the Murmot, Mivern Code, Fabric, Prism, Embed and Axiom instruction files and from the owner's recorded decisions. A reconciliation on 2026-11-26 compared the packs against the six source files, the playbook's revision material, the owner's saved agent memories and every owner instruction in the working thread. Its ledger and the decisions R-01 to R-36 are kept in the playbook's `reconciliation/` folder. Earlier versions of this page called coverage complete before that comparison had been done.

| Guidance | Home | Coverage |
|---|---|---|
| Shared engineering rules | `core` | Restored after the reconciliation, including the owner's decided Do/Avoid examples. Every rule section ends with a code pair. |
| Agent workflow, verification and review | `agent-workflow` | Targeted checks with CI running the full suite (R-01, R-16). Two cross-family final reviews by default (R-10). |
| Git hygiene | `git-hygiene` | Shared commit, staging, history and deploying-branch rules. Attribution and identity are personal (R-26). |
| Language, framework and layout conventions | Stack packs | Selected per path scope so each folder loads only its stack's rules. |
| Rich examples, expected failures and workflow steps | Skill resources | Worked references for React pagination, a Hono endpoint, Rails S3 uploads and a type-based React route, plus the workflow procedures. |
| Project decisions: architecture, commands, privacy, product policy, commit authority | `.atlas/rules/` and `.atlas/scopes/` | Never in a shared pack (R-19). |
| Personal preferences: communication, writing, model routing, council | Personal profile | Delivered at user scope to every detected host (R-22, R-33). |

Use two layers for examples. Each rule section carries a short Do/Avoid pair in always-read guidance. The longer implementation, counterexample and failure cases live next to a skill, so agents read them when the task matches.

Not yet verified: that each host loads the managed guidance and the installed skills in a fresh session, and how the guidance changes an implementation.
