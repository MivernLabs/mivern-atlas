import {
  type InstallPath,
  type SkillPin,
  type State,
  type StateWrite,
} from '../state/index.ts'

export function skillSyncState(
  raw: State,
  state: State,
  copies: readonly { name: string; pin: SkillPin; paths: InstallPath[] }[],
): { next: StateWrite; pinsChanged: boolean; selectionsChanged: boolean } {
  const pins = { ...state.pins }
  const records = { ...state.installs }

  for (const { name, pin, paths } of copies) {
    pins[name] = { ...pin, paths }
    records[name] = paths
  }

  // Skipped selections keep their install records, and the lock keeps
  // the routes an older version listed while their copies exist.
  const next = {
    selections: state.selections,
    pins,
    installs: records,
    lockRoutes: state.lockRoutes,
  }

  const pinsChanged =
    raw.legacyRoutes ||
    JSON.stringify(pins) !== JSON.stringify(raw.pins) ||
    JSON.stringify(records) !== JSON.stringify(raw.installs)

  const selectionsChanged =
    JSON.stringify(state.selections) !== JSON.stringify(raw.selections)

  return { next, pinsChanged, selectionsChanged }
}
