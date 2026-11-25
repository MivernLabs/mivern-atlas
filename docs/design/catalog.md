# Catalog and pilot

All packs are optional beyond the initial core selection created by `atlas init`. Language and layout packs describe Mivern house conventions. Choose the actual stack before adding a profile.

| Pack | Scope |
|---|---|
| `core` | Shared engineering and verification defaults |
| `react` | React lifecycle and UI responsibility. Version 1.2.0 adds a worked pagination reference to the remote-data ownership skill introduced in 1.1.0. |
| `typescript`, `python`, `rust`, `rails` | Language and framework house profiles |
| `hono-services`, `react-type-based`, `portable-library` | Optional application and library boundaries |
| `engineering-workflows` | Four skills for native facility selection, boundary validation, complexity review and verification evidence |

Select one workflow skill explicitly when a pack contains several:

```sh
atlas skill add engineering-workflows@1.0.0 --name boundary-validation --scope project --host codex --host claude
```

## Pilot acceptance

Use a disposable Murmot checkout. Preserve authored instructions and select only the shared and React packs that fit its existing query library. Commit the project manifest and lock selections in the pilot branch. Restore them in a second checkout and check that both hosts find the installed project skill in a fresh session.

Give an agent a small pagination task. Verify that it starts with the failing browser scenario, uses the selected query owner for page requests and avoids a second network or state lifecycle. Record where the guidance affected the decision and where additional steering was required.
