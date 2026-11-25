<!-- atlas-generated: sha256=ad8e8738463fc41a380ca99f585425ab8502591847c105e71536ff76ab6d8b24 -->
# Atlas guidance

Generated from .atlas/atlas.json. Put project-specific instructions in the root AGENTS.md.

<!-- core@1.0.0 -->

# Core engineering

- Use the smallest complete change that fits the selected architecture. Check the existing project and framework capabilities before adding a parallel mechanism. When a replacement is necessary, explain the requirement the existing path cannot serve.
- Keep guards and simple projections inline. Extract distinct responsibilities and substantial transformations. Use a project's selected response schema when it simplifies the public contract.
- Decode unknown data at its owning boundary. Pass typed values inward. Translate domain failures at the transport boundary according to the project's return or exception convention.
- Use existing safeguards when they enforce the required guarantee. Explain the gap and get a decision before adopting a different mechanism or materially changing the rollout.
- Preserve supported public interfaces or follow their deprecation policy. Replace internal interfaces directly when consumers can move together.
- Use the smallest meaningful test layer for libraries and APIs. Start user-facing web flow changes with a failing end-to-end scenario and add focused tests where they cover a distinct failure.
- Run checks directly or capture the full output and original exit status. Filter or summarize only after completion.
- Keep fixtures in tests and explicitly scoped prototypes. Shipping feature paths use their real integrations and report anything blocked or unverified.
