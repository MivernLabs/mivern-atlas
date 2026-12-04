import { join, posix } from 'node:path'
import { type Diagnostic, type OutputPart, mark } from '../output/index.ts'
import {
  type PathValue,
  portablePath,
  stat,
  isAccessDenied,
} from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { type SkillRoute, checkSkillRoute } from './routes.ts'
import { copyFileAdvice, copyFileObstruction } from './copy-obstruction.ts'
import { adviceLine, syncEffect } from './sync-advice.ts'
import { localEditsMessage } from './ownership.ts'
import { EditedMarkerUpdateStop } from './marker-messages.ts'
import {
  type RetirementCheck,
  formatTargetError,
  isUnsearchableFolder,
  retiredEntryDoctorMessage,
  syncTargetFailure,
} from './retirement/index.ts'
import {
  type CheckedRouteTargets,
  changedRouteDiagnostics,
} from './changed-route-diagnostics.ts'
import { failLine, recordedRouteFailure } from './recorded-route-diagnostics.ts'

// What doctor says about a route the lock records for a skill. Sync installs
// a route its hosts still use, so it reinstalls a missing copy and stops on
// local edits.
// Sync retires any other route, so doctor says what the retirement does
// with one whose path changed. reported means that a journal's line already
// reports the failed check of this route, which stops sync before it
// installs or retires anything, so that failure gets no line of its own.
// stopped means that a journal that stops sync names this route's copy.
// That journal may hold the copy, as an update does once it moved the copy
// into its staging folder, and sync stops before it installs the copy again.
// So a copy path that holds nothing gets no line that tells the user to run
// sync, and the journal's line reports the stop. restoring means that a
// removal puts the copy back from staging, so the missing copy gets no
// line of its own. readable means that the
// route and path checks passed, so doctor may read the copy's files. A copy
// with local edits is readable. denied means that the route or path check
// already reported a denial or route failure for this copy, so the leftover
// scan should not report it again.
export function routeDiagnostics(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  label: string
  labelPath: (file: string) => string
  routeLabel: string
  selectedRequest: string | undefined
  pending: boolean
  reported: boolean
  stopped: boolean
  restoring: boolean
  checksGuidance: boolean
  flags: string | undefined
  files?: readonly { path: string }[] | undefined
  retirement: RetirementCheck
}): {
  lines: Diagnostic[]
  readable: boolean
  denied: boolean
  skipLeftover?: boolean
  checkedTargets?: CheckedRouteTargets
} {
  const {
    root,
    scope,
    name,
    route,
    label,
    labelPath,
    routeLabel,
    selectedRequest,
    pending,
    reported,
    stopped,
    restoring,
    checksGuidance,
    flags,
    files,
    retirement,
  } = options

  const installed = selectedRequest !== undefined && !pending

  const fail = (message: Parameters<typeof failLine>[1]) =>
    failLine(label, message)

  const { targetAdvice } = retirement

  const targetLine = (
    message: Parameters<typeof failLine>[1],
    file = label,
  ): Diagnostic[] => [
    targetAdvice.line(selectedRequest ?? route.requested, file, message, name),
  ]

  let sharedMatch = false
  let checkedTargets: CheckedRouteTargets | undefined

  try {
    checkSkillRoute(root, scope, route)
  } catch (error) {
    const outcome = changedRouteDiagnostics({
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
    })

    if (!outcome.shared) return outcome

    sharedMatch = true
    checkedTargets = outcome.checkedTargets
  }

  if (selectedRequest === undefined && !stopped && !reported) {
    const overlap = retirement.routeOverlapError(route)

    if (overlap !== undefined) {
      retirement.markOverlapReported()

      return {
        lines: fail(errorMessage(overlap)),
        readable: false,
        denied: true,
        checkedTargets,
      }
    }
  }

  let entry
  let skillFile

  try {
    entry = stat(route.destination)

    if (entry && !entry.isDirectory()) {
      if (reported) return { lines: [], readable: false, denied: true }

      if (selectedRequest === undefined && !stopped) {
        const retired = retirement.retire(name, route.destination)

        const lines = syncAdviceLines(label, (earlier) =>
          retiredEntryDoctorMessage(retired, { earlier, flags }),
        )

        return { lines, readable: false, denied: true }
      }

      const obstruction = copyFileObstruction(route.destination, true)

      const message = targetAdvice.conditional
        ? obstruction
        : copyFileAdvice(obstruction, flags)

      return { lines: targetLine(message), readable: false, denied: true }
    }

    skillFile = entry && stat(join(route.destination, 'SKILL.md'))
  } catch (error) {
    if (isAccessDenied(error)) {
      const unsearchable = isUnsearchableFolder(route.destination)

      const routeFailure = unsearchable
        ? recordedRouteFailure({
            route,
            file: label,
            name,
            checksGuidance,
            retirement,
          })
        : undefined

      if (!installed)
        return routeFailure ?? { lines: [], readable: false, denied: false }

      return (
        routeFailure ?? {
          lines: targetLine(
            syncTargetFailure({
              root,
              scope,
              name,
              requested: route.requested,
              copy: route.destination,
              files,
              unsearchable,
              markerError: error,
            }),
          ),
          readable: false,
          denied: true,
        }
      )
    }

    return { lines: fail(errorMessage(error)), readable: false, denied: false }
  }

  const missing = !skillFile?.isFile()

  if (missing && (pending || stopped || restoring || reported))
    return { lines: [], readable: false, denied: false, checkedTargets }

  if (installed && !sharedMatch) {
    const checked = retirement.checkTarget(name, selectedRequest, files)

    if (checked.error !== undefined) {
      const localEdits = localEditsMessage(route.destination)

      if (errorMessage(checked.error) === localEdits) {
        return {
          lines: targetLine(localEdits),
          readable: !missing,
          denied: false,
        }
      }

      if (checked.error === retirement.overlapError(selectedRequest))
        retirement.markOverlapReported()

      return {
        lines: targetLine(
          formatTargetError(name, checked, targetAdvice.conditional),
          checked.error instanceof EditedMarkerUpdateStop
            ? labelPath(checked.error.markerPath)
            : label,
        ),
        readable: false,
        denied: true,
      }
    }
  }

  if (missing) {
    let lines: Diagnostic[] = []

    if (selectedRequest !== undefined) {
      lines = syncAdviceLines(label, (earlier) => [
        'Skill "',
        mark('skill', name),
        '" is missing from ',
        mark('path', portablePath(route.destination)),
        '. ',
        ...syncEffect({ effect: 'reinstalls it there.', earlier, flags }),
      ])
    } else if (entry) {
      const retired = retirement.retire(
        name,
        route.destination,
        route.requested,
      )

      const file =
        retired &&
        retired !== 'failed' &&
        'copy' in retired &&
        retired.copy.folderIssue
          ? posix.dirname(label)
          : label

      lines = syncAdviceLines(file, (earlier) =>
        retiredEntryDoctorMessage(retired, { earlier, flags }),
      )
    }

    return {
      lines,
      readable: false,
      denied: false,
      skipLeftover: selectedRequest === undefined && lines.length > 0,
      checkedTargets,
    }
  }

  return { lines: [], readable: true, denied: false, checkedTargets }
}

// A warning that says what sync does to a selected route once it passes
// every stop, when sync changes anything there.
function syncAdviceLines(
  file: string,
  build: (earlier: string | undefined) => OutputPart[] | undefined,
): Diagnostic[] {
  if (build(undefined) === undefined) return []

  return [
    adviceLine({ ok: true, level: 'warn', file }, ({ last }) => build(last)!),
  ]
}
