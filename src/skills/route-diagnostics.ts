import { join } from 'node:path'
import { type Diagnostic, mark, scopedCommandParts } from '../output/index.ts'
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
import {
  conditionalTargetAdvice,
  failedSkillNote,
  recordStopNote,
  syncEffect,
} from './sync-advice.ts'
import { localEditsMessage } from './ownership.ts'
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
  failLine,
  recordedRouteFailure,
} from './changed-route-diagnostics.ts'

// What doctor says about a route the lock records for a skill. Sync installs
// a route its hosts still use, so a missing or edited copy there stops it.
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
  routeLabel: string
  selectedRequest: string | undefined
  pending: boolean
  reported: boolean
  stopped: boolean
  restoring: boolean
  syncStops: boolean
  loadStop?: readonly string[]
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
    routeLabel,
    selectedRequest,
    pending,
    reported,
    stopped,
    restoring,
    syncStops,
    loadStop,
    flags,
    files,
    retirement,
  } = options

  const installed = selectedRequest !== undefined && !pending

  const fail = (message: Parameters<typeof failLine>[1]) =>
    failLine(label, message)

  const targetLine = (message: Parameters<typeof failLine>[1]): Diagnostic[] =>
    loadStop?.length
      ? [
          {
            ok: true,
            level: 'warn',
            file: label,
            message: conditionalTargetAdvice(message, loadStop),
          },
        ]
      : fail(message)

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

  let skillFile

  try {
    const entry = stat(route.destination)

    if (entry && !entry.isDirectory()) {
      if (reported) return { lines: [], readable: false, denied: true }

      if (selectedRequest === undefined && !stopped) {
        const retired = retirement.retire(name, route.destination)

        const message = retiredEntryDoctorMessage(
          retired,
          syncStops,
          flags,
          loadStop,
        )

        const lines: Diagnostic[] = message
          ? [{ ok: true, level: 'warn', file: label, message }]
          : []

        return { lines, readable: false, denied: true }
      }

      const obstruction = copyFileObstruction(route.destination, true)

      const message =
        syncStops || loadStop?.length
          ? obstruction
          : copyFileAdvice(obstruction, flags)

      return { lines: targetLine(message), readable: false, denied: true }
    }

    skillFile = entry && stat(join(route.destination, 'SKILL.md'))
  } catch (error) {
    if (isAccessDenied(error)) {
      const unsearchable = isUnsearchableFolder(route.destination)

      const routeFailure = unsearchable
        ? recordedRouteFailure(route, label)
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

  if (!skillFile?.isFile()) {
    if (stopped || restoring)
      return { lines: [], readable: false, denied: false, checkedTargets }

    if (installed && !sharedMatch) {
      const overlap = retirement.overlapError(selectedRequest)

      if (overlap !== undefined) {
        retirement.markOverlapReported()

        return {
          lines: fail(
            formatTargetError(
              name,
              { destination: route.destination, error: overlap },
              syncStops,
            ),
          ),
          readable: false,
          denied: true,
          checkedTargets,
        }
      }
    }

    if (sharedMatch) {
      return {
        lines: [
          {
            ok: true,
            level: 'warn',
            file: label,
            message: [
              'Skill "',
              mark('skill', name),
              '" is missing from ',
              mark('path', portablePath(route.destination)),
              '. ',
              ...syncEffect({
                effect: 'reinstalls it there.',
                syncStops,
                loadStop,
                flags,
              }),
            ],
          },
        ],
        readable: false,
        denied: false,
        checkedTargets,
      }
    }

    const missing = fail([
      'Skill "',
      mark('skill', name),
      '" is missing from its recorded install path. ',
      ...(syncStops
        ? recordStopNote()
        : [
            'Run ',
            ...scopedCommandParts('atlas sync', flags),
            '.',
            ...failedSkillNote(),
          ]),
    ])

    return { lines: missing, readable: false, denied: false, checkedTargets }
  }

  if (installed && !sharedMatch) {
    const checked = retirement.checkTarget(name, selectedRequest, files)

    if (checked.error !== undefined) {
      const localEdits = localEditsMessage(route.destination)

      if (errorMessage(checked.error) === localEdits) {
        return {
          lines: targetLine(localEdits),
          readable: true,
          denied: false,
        }
      }

      if (checked.error === retirement.overlapError(selectedRequest))
        retirement.markOverlapReported()

      return {
        lines: targetLine(
          formatTargetError(
            name,
            checked,
            syncStops || Boolean(loadStop?.length),
          ),
        ),
        readable: false,
        denied: true,
      }
    }
  }

  return { lines: [], readable: true, denied: false, checkedTargets }
}
