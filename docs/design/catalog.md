# Catalog and pilot

All packs are optional beyond the initial `core` selection created by `atlas init`. Add `agent-workflow` to any project where agents commit, delegate or report checks.

| Pack | Scope | Skills |
|---|---|---|
| `core` | Change scope, design and ownership, control flow, errors and resources, readability, secrets and security, tests | |
| `agent-workflow` | Task authority, documents, reference material, verification and reporting, handoff, delegation and review, model-routing mechanics, Git and attribution | |
| `typescript` | Contracts, evidence instead of assertions, class and function units, runtime pins | |
| `python` | Typed contracts, structure, errors and tests | |
| `rust` | Types, errors and panics, unsafe code, lints and dependencies | |
| `rust-no-std` | Freestanding targets, hardware access, ABI layout, host feature isolation | |
| `rails` | Framework roles, data and concurrency, native configuration and storage | `active-storage-uploads` |
| `ruby-sorbet` | Sigil floors, signatures, generated RBIs, unknown values | |
| `graphql-api` | Schema organization and public contract integrity | |
| `react` | Remote data ownership, components and hooks, accessibility, copy and safety | `remote-data-ownership` |
| `react-type-based` | Exclusive type-based React layout | `react-route-slice` |
| `component-library` | Published UI library and its consumers | |
| `hono-services` | Hono routes, services, contracts and upstream calls | `hono-endpoint` |
| `portable-library` | Multi-runtime SDK and library boundaries | |
| `ml-experiments` | Experiment reproducibility, data and evaluation integrity, large data and remote jobs | |
| `engineering-workflows` | Short always-read pointer to the procedures | `native-facility-selection`, `boundary-validation`, `review-engineering-complexity`, `verify-change-evidence`, `dependency-maintenance` |

Language and layout packs describe Mivern house conventions. Choose the actual stack before adding a profile. A project's authored files in `.atlas/rules/` can replace a pack rule by naming it and stating the replacement.

## Selections for existing projects

These selections cover the reusable guidance in each project's current `AGENTS.md`. The project-specific decisions belong in `.atlas/rules/`: its documents, workspace layout, exact commands, runtime pins, privacy and product policy, commit authority, review thresholds and model defaults.

| Project | Packs |
|---|---|
| Murmot | `core`, `agent-workflow`, `typescript`, `hono-services`, `portable-library`, `react`, `engineering-workflows` |
| Mivern Code | `core`, `agent-workflow`, `typescript`, `portable-library`, `engineering-workflows` |
| Mivern Fabric | `core`, `agent-workflow`, `rails`, `ruby-sorbet`, `graphql-api`, `typescript`, `react`, `react-type-based`, `python`, `component-library`, `engineering-workflows` |
| Mivern Prism | `core`, `agent-workflow`, `typescript`, `react`, `component-library` |
| Mivern Embed | `core`, `agent-workflow`, `python`, `ml-experiments`, `engineering-workflows` |
| Axiom | `core`, `agent-workflow`, `rust`, `rust-no-std` |

Select one workflow skill explicitly when a pack contains several:

```sh
atlas skill add engineering-workflows@1.0.0 --name boundary-validation --scope project --host codex --host claude
```

## Pilot acceptance

Use a disposable Murmot checkout. Preserve authored instructions and select only the shared and React packs that fit its existing query library. Commit the project manifest and lock selections in the pilot branch. Restore them in a second checkout and check that both hosts find the installed project skill in a fresh session.

Give an agent a small pagination task. Verify that it starts with the failing browser scenario, uses the selected query owner for page requests and avoids a second network or state lifecycle. Record where the guidance affected the decision and where additional steering was required.
