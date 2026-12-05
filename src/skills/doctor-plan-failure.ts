import { type Diagnostic } from '../output/index.ts'
import {
  type PathValue,
  DestinationOverlap,
  UnsafeDestination,
  isUnresolvable,
} from '../files/index.ts'
import {
  AtlasError,
  errorMessage,
  isProgrammingError,
} from '../errors/index.ts'
import { SkillLineEndingError } from './checkout-line-endings.ts'
import { routePlanCause, routePlanError } from './route-plan-error.ts'
import {
  type SkillHost,
  type SkillPin,
  type SkillScope,
  type migrateSkillState,
  installRecords,
  matchingPin,
} from './state/index.ts'
import { decodeRoute } from './routes.ts'
import { OfflineSkillError } from './load.ts'
import { syncHosts } from './sync-hosts.ts'
import {
  type SkillFailure,
  SkillSyncFailure,
  formatSkillFailure,
} from './sync/index.ts'
import { type DoctorSyncPlan } from './doctor-plan.ts'
import { EditedMarkerUpdateStop } from './marker-messages.ts'

// Turns the error sync's planning step threw into what doctor reports, or
// rethrows an error sync would rethrow.
export function planFailure(
  error: unknown,
  options: Parameters<typeof loadFailureDiagnostics>[1] & {
    label: (file: string) => string
  },
): DoctorSyncPlan {
  // Sync rethrows a programming error that route planning wrapped.
  const cause = routePlanCause(error)

  if (isProgrammingError(cause)) throw cause

  const failure =
    error instanceof SkillSyncFailure ? error.failures[0] : undefined

  const routeFailure = routePlanError(error)
  const requested = routeFailure?.requested ?? failure?.requested

  if (requested !== undefined) {
    const message = failure ? formatSkillFailure(failure) : errorMessage(cause)
    const targetError = failure?.error ?? cause

    return {
      targetStop: {
        requested,
        file: options.label(requested),
        message,
        name: failure?.name,
        ...(targetError instanceof SkillLineEndingError
          ? { recovery: { why: targetError.why, next: targetError.next } }
          : {}),
        ...(targetError instanceof EditedMarkerUpdateStop
          ? { markerPath: targetError.markerPath }
          : {}),
      },
      overlap: cause instanceof DestinationOverlap ? cause : undefined,
      loadStop: [],
      diagnostics: [],
    }
  }

  if (error instanceof DestinationOverlap)
    return { overlap: error, loadStop: [], diagnostics: [] }

  if (error instanceof SkillSyncFailure) {
    if (error.phase !== 'load') {
      return {
        overlap: undefined,
        loadStop: [],
        diagnostics: [],
        planStop: failure && {
          name: failure.name,
          cause: errorMessage(failure.error),
          message: formatSkillFailure(failure),
        },
      }
    }

    return {
      overlap: undefined,
      ...loadFailureDiagnostics(error.failures, options),
    }
  }

  if (
    error instanceof UnsafeDestination ||
    isUnresolvable(error) ||
    (error instanceof AtlasError && error.code === 'read-refused')
  )
    return { overlap: undefined, loadStop: [], diagnostics: [] }

  throw error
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
      ...(error instanceof SkillLineEndingError
        ? { recovery: { why: error.why, next: error.next } }
        : {}),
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
