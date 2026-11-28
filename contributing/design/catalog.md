# Catalog and pilot

All packs are optional beyond the initial `core` selection that project `atlas init` creates. Personal profiles start with no packs. Add `agent-workflow` to any project where agents commit, delegate or report checks.

| Pack | Scope | Skills |
|---|---|---|
| `core` | Change scope and compatibility, design and ownership, safeguards, prototypes, entry points and readability, boundaries and failures, toolchains, data and security, tests, copy | |
| `agent-workflow` | Task authority, documents and references, targeted verification, delegation and reviews, handoff | |
| `git-hygiene` | Conventional Commits, explicit staging, history rewriting, deploying-branch CI gate, releases | |
| `docs-writing` | READMEs as public docs, comments, planning and research documents, docs-only checks | |
| `engineering-workflows` | Index of the workflow skills | `native-facility-selection`, `boundary-validation`, `review-engineering-complexity`, `verify-change-evidence`, `dependency-maintenance`, `project-bootstrap` |
| `typescript` | Contracts, evidence instead of assertions, narrowing, runtime and style | |
| `typescript-classes` | Opt-in: contract and stateful units as classes implementing an interface | |
| `zod` | Opt-in: Zod schemas at external boundaries and derived types | |
| `python` | Typed contracts, structure, errors and tests | |
| `rust` | Types, errors and panics, unsafe code, lints and dependencies | |
| `rust-no-std` | Freestanding targets, hardware access, ABI layout, emulator and hardware tests | |
| `rails` | Framework roles, data and concurrency, native configuration and storage, uploads, CSRF | `active-storage-uploads` |
| `ruby-sorbet` | Sigil floors, signatures, generated RBIs, unknown values | |
| `graphql-api` | Schema organization and public contract integrity | |
| `react` | Remote data ownership, components and hooks, safety and browser review | `remote-data-ownership` |
| `react-type-based` | Exclusive type-based React layout | `react-route-slice` |
| `component-library` | Published UI library and its consumers | |
| `design-system` | React Aria and Panda design systems: Storybook, states and themes, phone, motion and accessibility checks | |
| `hono-services` | Hono routes, services, contracts and upstream calls | `hono-endpoint` |
| `cloudflare-workers` | Workers runtime boundaries, bindings, background work, D1 and queues, preview evidence | |
| `portable-library` | Multi-runtime SDK and library boundaries | |
| `ml-experiments` | Experiment reproducibility, data and evaluation integrity, large data and remote jobs | |

Language and layout packs describe Mivern house conventions. Choose the actual stack before adding a pack. A project's own rules in `.atlas/rules/` and `.atlas/scopes/` take precedence over any pack rule they contradict. Personal rules, such as communication preferences, model routing and Git attribution, belong in a personal profile and not in this catalog.

## Selections for existing projects

Root packs apply to the whole repository. Stack packs go in per-path scopes (`atlas add <pack> --path <folder>`) so each folder loads only its own stack rules and every instruction file stays within host size limits. Project-specific decisions belong in `.atlas/rules/` or `.atlas/scopes/`: documents, workspace layout, exact commands, runtime pins, privacy and product policy, commit authority and review thresholds.

| Project | Root packs | Scoped packs |
|---|---|---|
| Murmot | `core`, `agent-workflow`, `git-hygiene`, `docs-writing`, `engineering-workflows` | API: `typescript`, `typescript-classes`, `zod`, `hono-services`, `cloudflare-workers`. Web: `typescript`, `react`, `react-type-based`, `component-library`. Library packages: `typescript`, `portable-library`. |
| Mivern Code | `core`, `agent-workflow`, `git-hygiene`, `docs-writing`, `engineering-workflows`, `typescript`, `typescript-classes` | Portable packages: `portable-library` |
| Mivern Fabric | `core`, `agent-workflow`, `git-hygiene`, `docs-writing`, `engineering-workflows` | Control plane: `rails`, `ruby-sorbet`, `graphql-api`. Frontend: `typescript`, `react`, `react-type-based`, `component-library`. Python packages: `python`. |
| Mivern Prism | `core`, `agent-workflow`, `git-hygiene`, `docs-writing`, `typescript`, `react`, `component-library`, `design-system` | |
| Mivern Embed | `core`, `agent-workflow`, `git-hygiene`, `docs-writing`, `engineering-workflows`, `python`, `ml-experiments` | |
| Axiom | `core`, `agent-workflow`, `git-hygiene`, `docs-writing`, `rust`, `rust-no-std` | |

Select one workflow skill explicitly when a pack contains several:

```sh
atlas skill add engineering-workflows@1.0.0 --name boundary-validation --scope project
```

## Pilot acceptance

Use a disposable Murmot checkout. Move its authored instructions into `.atlas/rules/` and scope files, select the packs above, and commit the manifest and lock in the pilot branch. Restore them in a second checkout. Check in a fresh session that each host finds the managed guidance and the installed project skills.

Give an agent a small pagination task. Verify that it starts with the failing browser scenario, uses the selected query owner for page requests and avoids a second network or state lifecycle. Record where the guidance affected the decision and where additional steering was required.
