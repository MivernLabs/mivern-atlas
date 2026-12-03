import { type Diagnostic, type OutputLine } from '../output/index.ts'
import { type PathValue, isAccessDenied, stat } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { type SkillRoute } from './routes.ts'
import { tryPhysicalAlias, unresolvedMessage } from './path-forms.ts'
import { recordedRouteForms } from './protected-paths.ts'
import { conditionalTargetAdvice } from './sync-advice.ts'
import {
  type RetirementCheck,
  changedRouteOutcome,
  formatTargetError,
} from './retirement/index.ts'

export type CheckedRouteTargets = {
  requested: string[]
  destinations: string[]
}

export type ChangedRouteResult =
  | {
      shared: true
      checkedTargets: CheckedRouteTargets
    }
  | {
      shared: false
      lines: Diagnostic[]
      readable: boolean
      denied: boolean
      skipLeftover?: boolean
      checkedTargets: CheckedRouteTargets
    }

export function failLine(file: string, message: OutputLine): Diagnostic[] {
  return [{ ok: false, level: 'fail', file, message }]
}

export function recordedRouteFailure(
  route: SkillRoute,
  file: string,
): { lines: Diagnostic[]; readable: false; denied: true } | undefined {
  try {
    recordedRouteForms(route)
  } catch (routeError) {
    return {
      lines: failLine(file, errorMessage(routeError)),
      readable: false,
      denied: true,
    }
  }
}

// Handles a recorded route after checkSkillRoute throws. Runs sync's target
// check on the live route, detects when another selected host owns the
// recorded destination, and falls back to retirement or route resolution
// outcomes matching sync.
export function changedRouteDiagnostics(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  label: string
  routeLabel: string
  selectedRequest: string | undefined
  reported: boolean
  stopped: boolean
  syncStops: boolean
  loadStop?: readonly string[]
  flags: string | undefined
  files?: readonly { path: string }[] | undefined
  retirement: RetirementCheck
  error: unknown
}): ChangedRouteResult {
  const {
    root,
    scope,
    name,
    route,
    label,
    routeLabel,
    selectedRequest,
    reported,
    stopped,
    syncStops,
    loadStop,
    flags,
    files,
    retirement,
    error,
  } = options

  const targetLine = (message: OutputLine): Diagnostic[] =>
    loadStop?.length
      ? [
          {
            ok: true,
            level: 'warn',
            file: label,
            message: conditionalTargetAdvice(message, loadStop),
          },
        ]
      : failLine(label, message)

  const checkedTargets: CheckedRouteTargets = {
    requested: [],
    destinations: [],
  }

  const routeResolutionFailure = (
    file = label,
  ): ChangedRouteResult | undefined => {
    const failure = recordedRouteFailure(route, file)

    return failure && { shared: false, ...failure, checkedTargets }
  }

  const routeFailureOr = (message: OutputLine): ChangedRouteResult =>
    routeResolutionFailure() ?? {
      shared: false,
      lines: failLine(label, message),
      readable: false,
      denied: true,
      checkedTargets,
    }

  if (reported) {
    checkedTargets.requested.push(route.requested)

    return {
      shared: false,
      lines: [],
      readable: false,
      denied: true,
      checkedTargets,
    }
  }

  if (stopped && selectedRequest !== undefined) {
    checkedTargets.requested.push(selectedRequest)

    return (
      routeResolutionFailure(routeLabel) ?? {
        shared: false,
        lines: [],
        readable: false,
        denied: false,
        checkedTargets,
      }
    )
  }

  let liveDestination: string | undefined

  // Sync plans installs on the live route, which can fail when the host
  // folder resolves to a file, changes spelling or lands on a blocked copy.
  if (selectedRequest !== undefined) {
    const checked = retirement.checkTarget(name, selectedRequest, files)
    checkedTargets.requested.push(selectedRequest)

    // Sync resolves the recorded path before it checks the selected target.
    if (checked.error !== undefined) {
      checkedTargets.destinations.push(checked.destination)

      const routeFailure = routeResolutionFailure()

      if (routeFailure) return routeFailure

      if (checked.error === retirement.overlapError(selectedRequest))
        retirement.markOverlapReported()

      return {
        shared: false,
        lines: targetLine(
          formatTargetError(
            name,
            checked,
            syncStops || Boolean(loadStop?.length),
          ),
        ),
        readable: false,
        denied: true,
        checkedTargets,
      }
    }

    if (checked.destination === route.destination) {
      const routeFailure = routeResolutionFailure()

      if (routeFailure) return routeFailure

      checkedTargets.destinations.push(route.destination)

      return { shared: true, checkedTargets }
    }

    // Sync keeps a recorded copy that another selected host installs to.
    const owner = retirement.targets(name).has(route.destination)
      ? retirement.targetOf(route.destination)
      : undefined

    if (owner?.name === name && owner.destination === route.destination) {
      checkedTargets.requested.push(owner.requested)
      checkedTargets.destinations.push(route.destination)
      const shared = retirement.checkTarget(name, owner.requested, files)

      if (shared.error !== undefined) {
        const routeFailure = routeResolutionFailure()

        if (routeFailure) return routeFailure

        if (shared.error === retirement.overlapError(owner.requested))
          retirement.markOverlapReported()

        return {
          shared: false,
          lines: targetLine(
            formatTargetError(
              name,
              shared,
              syncStops || Boolean(loadStop?.length),
            ),
          ),
          readable: false,
          denied: true,
          checkedTargets,
        }
      }

      const routeFailure = routeResolutionFailure()

      if (routeFailure) return routeFailure

      return { shared: true, checkedTargets }
    }

    checkedTargets.destinations.push(checked.destination)
    liveDestination = checked.destination
  }

  const changed = changedRouteOutcome({
    root,
    scope,
    name,
    route,
    retirement,
    syncStops,
    loadStop,
    flags,
    liveDestination,
  })

  if (changed?.level === 'warn') {
    const routeFailure = routeResolutionFailure(routeLabel)

    if (routeFailure) return routeFailure

    const physical = tryPhysicalAlias(route.destination)

    // When the recorded path passes through a new link to the live copy,
    // skipping its physical path would hide that live copy. A recorded path
    // that is itself a link can point to an unrelated folder on disk, so its
    // target keeps its leftover check.
    const skipLeftover =
      physical !== undefined &&
      physical !== liveDestination &&
      !stat(route.destination)?.isSymbolicLink()

    return {
      shared: false,
      lines: [
        { ok: true, level: 'warn', file: label, message: changed.message },
      ],
      readable: false,
      denied: false,
      skipLeftover,
      checkedTargets,
    }
  }

  if (changed?.level === 'fail' && !stopped)
    return routeFailureOr(changed.message)

  const deniedCode = accessDeniedCause(error)

  if (deniedCode !== undefined)
    return routeFailureOr(unresolvedMessage(route.destination, deniedCode))

  return routeFailureOr(errorMessage(error))
}

function accessDeniedCause(error: unknown): string | undefined {
  let current: unknown = error

  for (let depth = 0; depth < 5 && current !== undefined; depth++) {
    if (isAccessDenied(current)) return (current as NodeJS.ErrnoException).code

    current = current instanceof Error ? current.cause : undefined
  }
}
