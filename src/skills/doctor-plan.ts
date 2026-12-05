import {
  type CommandScope,
  type Diagnostic,
  type DiagnosticRecovery,
  type OutputLine,
} from '../output/index.ts'
import {
  type PathValue,
  type DestinationOverlap,
  DestinationPlan,
} from '../files/index.ts'
import { checkGithubInterrupt } from '../github/index.ts'
import { errorMessage } from '../errors/index.ts'
import { physicalIfReadable } from './path-forms.ts'
import {
  type SkillHost,
  type SkillState,
  type migrateSkillState,
  matchingPin,
} from './state/index.ts'
import { tryIdentity } from './retirement/index.ts'
import { prepareSkillSync } from './sync/index.ts'
import { planFailure } from './doctor-plan-failure.ts'

export type SkillSyncPlan =
  | { kind: 'ready'; destinations: DestinationPlan }
  | { kind: 'unprofiled' }
  // pathsCause is sync's message when reading the journals and recorded
  // routes stops guidance planning.
  | {
      kind: 'stopped'
      file?: string
      diagnostic?: Diagnostic
      pathsCause?: string
    }
  | { kind: 'overlap'; diagnostic: Diagnostic }

export type DoctorSyncPlan = {
  targetStop?: {
    requested: string
    file: string
    message: OutputLine
    name?: string
    markerPath?: string
    recovery?: DiagnosticRecovery
  }
  // A skill the planner rejected without naming a route, with sync's message
  // and the error of the route it rejected.
  planStop?: { name: string; cause: string; message: OutputLine }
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
// destination overlap, skill load failure or install target sync stops on.
export async function runDoctorSyncPlan(options: {
  cwd: string
  root: PathValue
  command: CommandScope
  home?: string
  state: ReturnType<typeof migrateSkillState>
  selected: SkillHost[]
  profile: boolean
  label: (file: string) => string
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
    label,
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

    return planFailure(error, {
      root,
      scope: command.scope,
      state,
      selected,
      profile,
      label,
      lockLabel,
      manifestLabel,
    })
  }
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
