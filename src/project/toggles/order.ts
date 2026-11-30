import { type DisabledSection, type Manifest } from '../../manifest/index.ts'
import { type ToggleGroup } from './groups.ts'

// Disabled lists in the order of the pinned version, as the comment line
// lists them, so concurrent edits merge cleanly. Entries that turn off no
// section keep their order at the end.
export function orderedDisabled(
  manifest: Manifest,
  groups: { root: ToggleGroup; scopes: ReadonlyMap<string, ToggleGroup> },
): Manifest {
  const order = (
    disabled: Manifest['disabled'],
    group: ToggleGroup | undefined,
  ) =>
    disabled === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(disabled).map(([name, entries]) => [
            name,
            sortEntries(entries, group?.toggles[name]?.positions),
          ]),
        )

  return {
    ...manifest,
    ...(manifest.disabled === undefined
      ? {}
      : { disabled: order(manifest.disabled, groups.root) }),
    ...(manifest.scopes === undefined
      ? {}
      : {
          scopes: Object.fromEntries(
            Object.entries(manifest.scopes).map(([folder, scope]) => [
              folder,
              scope.disabled === undefined
                ? scope
                : {
                    ...scope,
                    disabled: order(scope.disabled, groups.scopes.get(folder)),
                  },
            ]),
          ),
        }),
  }
}

function sortEntries(
  entries: readonly DisabledSection[],
  positions: readonly (number | undefined)[] | undefined,
): DisabledSection[] {
  return entries
    .map((entry, index) => ({
      entry,
      position: positions?.[index] ?? Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => (a.position === b.position ? 0 : a.position - b.position))
    .map(({ entry }) => entry)
}
