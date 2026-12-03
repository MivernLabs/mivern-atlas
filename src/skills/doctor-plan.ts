import { type CommandScope, type Diagnostic } from '../output/index.ts'
import {
  type PathValue,
  DestinationOverlap,
  DestinationPlan,
  UnsafeDestination,
  isUnresolvable,
} from '../files/index.ts'
import { checkGithubInterrupt } from '../github/index.ts'
import { AtlasError, errorMessage } from '../errors/index.ts'
import { physicalIfReadable } from './path-forms.ts'
import {
  type SkillHost,
  type SkillPin,
  type SkillScope,
  type SkillState,
  type migrateSkillState,
  installRecords,
  matchingPin,
} from './state/index.ts'
import { decodeRoute } from './routes.ts'
import { OfflineSkillError } from './load.ts'
import { syncHosts } from './sync-hosts.ts'
import { tryIdentity } from './retirement/index.ts'
import {
  type SkillFailure,
  SkillSyncFailure,
  formatSkillFailure,
  prepareSkillSync,
} from './sync/index.ts'

export type SkillSyncPlan =
  | { kind: 'ready'; destinations: DestinationPlan }
  | { kind: 'unprofiled' }
  | { kind: 'stopped'; diagnostic?: Diagnostic }
  | { kind: 'overlap'; diagnostic: Diagnostic }

export type DoctorSyncPlan = {
  overlap: DestinationOverlap | undefined
  loadStop: readonly string[]
  diagnostics: Diagnostic[]
}

export function cachedSkillFiles(
  ledger: SkillState,
  state: ReturnType<typeof migrateSkillState>,
): (name: string) => readonly { path: string }[] | undefined {
  return (name) => {
    const selection = Object.hasOwn(state.selections, name)
      ? state.selections[name]!
      : undefined

    if (!selection) return undefined

    const pin = matchingPin(state, name, selection)

    if (!pin) return undefined

    try {
      return ledger.cached(pin)?.files
    } catch {
      return undefined
    }
  }
}

// Runs sync's own offline planning step read-only to find the first
// destination overlap or skill load failure sync stops on.
export async function runDoctorSyncPlan(options: {
  cwd: string
  root: PathValue
  command: CommandScope
  home?: string
  state: ReturnType<typeof migrateSkillState>
  selected: SkillHost[]
  profile: boolean
  lockLabel: string
  manifestLabel: string
  syncPlan: SkillSyncPlan
  syncStops: boolean
}): Promise<DoctorSyncPlan> {
  checkGithubInterrupt()

  const {
    cwd,
    root,
    command,
    home,
    state,
    selected,
    profile,
    lockLabel,
    manifestLabel,
    syncPlan,
    syncStops,
  } = options

  if (syncStops || syncPlan.kind === 'stopped' || syncPlan.kind === 'overlap') {
    return { overlap: undefined, loadStop: [], diagnostics: [] }
  }

  const destinations =
    syncPlan.kind === 'ready'
      ? syncPlan.destinations
      : new DestinationPlan(root)

  try {
    const sync = await prepareSkillSync(cwd, command, home, true)
    checkGithubInterrupt()
    sync.validate(destinations)
    checkGithubInterrupt()

    return { overlap: undefined, loadStop: [], diagnostics: [] }
  } catch (error) {
    checkGithubInterrupt()

    if (error instanceof DestinationOverlap)
      return { overlap: error, loadStop: [], diagnostics: [] }

    if (error instanceof SkillSyncFailure) {
      if (error.phase !== 'load')
        return { overlap: undefined, loadStop: [], diagnostics: [] }

      const loaded = loadFailureDiagnostics(error.failures, {
        root,
        scope: command.scope,
        state,
        selected,
        profile,
        lockLabel,
        manifestLabel,
      })

      return { overlap: undefined, ...loaded }
    }

    if (
      error instanceof UnsafeDestination ||
      isUnresolvable(error) ||
      (error instanceof AtlasError && error.code === 'read-refused')
    )
      return { overlap: undefined, loadStop: [], diagnostics: [] }

    throw error
  }
}

function loadFailureDiagnostics(
  failures: readonly SkillFailure[],
  options: {
    root: PathValue
    scope: SkillScope
    state: ReturnType<typeof migrateSkillState>
    selected: SkillHost[]
    profile: boolean
    lockLabel: string
    manifestLabel: string
  },
): { diagnostics: Diagnostic[]; loadStop: string[] } {
  const { root, scope, state, selected, profile, lockLabel, manifestLabel } =
    options

  const diagnostics: Diagnostic[] = []
  const loadStop: string[] = []

  for (const failure of failures) {
    const { name, error } = failure

    const selection = Object.hasOwn(state.selections, name)
      ? state.selections[name]
      : undefined

    const pin = selection && matchingPin(state, name, selection)

    // Missing or stale lock entries are reported by selectionDiagnostics,
    // while still stopping sync during skill load.
    if (!pin) {
      loadStop.push(name)

      continue
    }

    const planned = syncHosts({
      name,
      selection,
      installs: installRecords(state, name),
      active: scope === 'user' ? selected : undefined,
      profile,
    })

    // Undecodable routes of a skipped skill are reported by scanRecordedRoutes.
    if (planned.skip !== undefined && hasInvalidRoute(root, scope, name, pin))
      continue

    if (error instanceof OfflineSkillError) {
      diagnostics.push({
        ok: true,
        level: 'warn',
        file: lockLabel,
        message: `Doctor could not plan skill "${name}" offline. ${errorMessage(error)}`,
      })

      continue
    }

    loadStop.push(name)

    diagnostics.push({
      ok: false,
      level: 'fail',
      file: manifestLabel,
      message: formatSkillFailure(failure),
    })
  }

  return { diagnostics, loadStop }
}

function hasInvalidRoute(
  root: PathValue,
  scope: SkillScope,
  name: string,
  pin: SkillPin,
): boolean {
  for (const path of pin.paths ?? []) {
    try {
      decodeRoute(root, scope, name, path)
    } catch {
      return true
    }
  }

  return false
}

export function overlapDiagnostic(
  overlap: DestinationOverlap,
  label: (file: string) => string,
): {
  diagnostic: Diagnostic
  deniedCopies: string[]
  deniedIdentities: string[]
} {
  const deniedCopies: string[] = []
  const deniedIdentities: string[] = []

  for (const path of [overlap.requested, overlap.destination]) {
    deniedCopies.push(path, physicalIfReadable(path))

    const identity = tryIdentity(path)

    if (identity !== undefined) deniedIdentities.push(identity)
  }

  return {
    diagnostic: {
      ok: false,
      level: 'fail',
      file: label(overlap.requested),
      message: errorMessage(overlap),
    },
    deniedCopies,
    deniedIdentities,
  }
}
