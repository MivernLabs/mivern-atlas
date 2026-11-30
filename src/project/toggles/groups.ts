import { type PackToggles, selectionToggles } from '../../guidance/index.ts'
import {
  type Manifest,
  type PackGroups,
  type Selection,
} from '../../manifest/index.ts'

// The disabled sections of one root, scope or profile, parsed once for the
// guidance, the warnings and the write order.
export type ToggleGroup = {
  readonly folder: string | undefined
  readonly packs: Record<string, Selection>
  readonly toggles: Record<string, PackToggles>
}

export function toggleGroups(
  manifest: Manifest,
  resolved: PackGroups<Selection>,
): { root: ToggleGroup; scopes: Map<string, ToggleGroup> } {
  const scopes = new Map(
    Object.entries(resolved.scopes ?? {}).map(([folder, { packs }]) => [
      folder,
      toggleGroup(packs, manifest.scopes?.[folder]?.disabled, folder),
    ]),
  )

  return { root: toggleGroup(resolved.packs, manifest.disabled), scopes }
}

export function toggleGroup(
  packs: Record<string, Selection>,
  disabled: Manifest['disabled'],
  folder?: string,
): ToggleGroup {
  return { folder, packs, toggles: selectionToggles(packs, disabled) }
}
