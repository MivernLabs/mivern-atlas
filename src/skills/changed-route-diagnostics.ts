import { type Diagnostic, type OutputLine } from '../output/index.ts'
import { type PathValue, isAccessDenied } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { type SkillRoute } from './routes.ts'
import { tryPhysicalAlias, unresolvedMessage } from './path-forms.ts'
import { recordedRouteFailure } from './recorded-route-diagnostics.ts'
import { adviceLine } from './sync-advice.ts'
import { EditedMarkerUpdateStop } from './marker-messages.ts'
import {
  type RetirementCheck,
  changedRouteOutcome,
  statRetiringCopy,
  targetDiagnosticMessage,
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
  labelPath: (file: string) => string
  routeLabel: string
  selectedRequest: string | undefined
  reported: boolean
  stopped: boolean
  checksGuidance: boolean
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
    labelPath,
    routeLabel,
    selectedRequest,
    reported,
    stopped,
    checksGuidance,
    flags,
    files,
    retirement,
    error,
  } = options

  const checkedTargets: CheckedRouteTargets = {
    requested: [],
    destinations: [],
  }

  const routeResolutionFailure = (
    file = label,
  ): ChangedRouteResult | undefined => {
    const failure = recordedRouteFailure({
      route,
      file,
      name,
      checksGuidance,
      retirement,
    })

    return failure && { shared: false, ...failure, checkedTargets }
  }

  const routeFailureOr = (message: OutputLine): ChangedRouteResult =>
    routeResolutionFailure() ?? {
      shared: false,
      lines: [
        retirement.targetAdvice.line(route.requested, label, message, name),
      ],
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
        lines: [
          retirement.targetAdvice.line(
            selectedRequest,
            checked.error instanceof EditedMarkerUpdateStop
              ? labelPath(checked.error.markerPath)
              : label,
            targetDiagnosticMessage(
              name,
              checked,
              retirement.targetAdvice.conditional,
            ),
            name,
          ),
        ],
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
          lines: [
            retirement.targetAdvice.line(
              owner.requested,
              shared.error instanceof EditedMarkerUpdateStop
                ? labelPath(shared.error.markerPath)
                : label,
              targetDiagnosticMessage(
                name,
                shared,
                retirement.targetAdvice.conditional,
              ),
              name,
            ),
          ],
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
    flags,
    liveDestination,
  })

  if (changed?.level === 'fail' && !stopped) {
    const routeFailure = routeResolutionFailure()

    if (routeFailure) return routeFailure

    return {
      shared: false,
      lines: [
        retirement.targetAdvice.retirement(
          changed.requested,
          label,
          changed.message,
          name,
        ),
      ],
      readable: false,
      denied: true,
      checkedTargets,
    }
  }

  if (changed?.level === 'warn') {
    const routeFailure = routeResolutionFailure(routeLabel)

    if (routeFailure) return routeFailure

    const physical = tryPhysicalAlias(route.destination)

    // When the recorded path passes through a new link to the live copy,
    // skipping its physical path would hide that live copy. A recorded path
    // that is itself a link can point to an unrelated folder on disk, so its
    // target keeps its leftover check.
    const canSkipLeftover =
      physical !== undefined &&
      physical !== liveDestination &&
      !statRetiringCopy(root, scope, route)?.isSymbolicLink()

    // A second recorded route to this destination can still retire the copy.
    const retirementAtDestination = canSkipLeftover
      ? retirement.retire(name, route.destination)
      : undefined

    const skipLeftover =
      canSkipLeftover &&
      (retirementAtDestination === undefined ||
        retirementAtDestination === 'failed' ||
        ('copy' in retirementAtDestination &&
          retirementAtDestination.copy.changedRoute !== undefined))

    return {
      shared: false,
      lines: [
        adviceLine({ ok: true, level: 'warn', file: label }, changed.advice),
      ],
      readable: false,
      denied: false,
      skipLeftover,
      checkedTargets,
    }
  }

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
