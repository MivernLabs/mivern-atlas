import { join } from 'node:path'
import { mark, scopedCommandParts, type OutputLine } from '../output/index.ts'
import { type Diagnostic } from '../project/index.ts'
import {
  type PathValue,
  UnsafeDestination,
  portablePath,
  stat,
  isAccessDenied,
} from '../files/index.ts'
import { AtlasError, errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import {
  type SkillRoute,
  checkSkillRoute,
  skillDestination,
  skillResources,
} from './routes.ts'
import { failedSkillNote, recordStopNote } from './sync-advice.ts'
import { hasLocalEdits, localEditsMessage } from './ownership.ts'
import { unresolvedMessage } from './path-forms.ts'
import { recordedRouteForms } from './protected-paths.ts'
import {
  type RetirementCheck,
  changedRouteMessage,
  isUnsearchableFolder,
  syncTargetFailure,
} from './retirement/index.ts'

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
  installed: boolean
  reported: boolean
  stopped: boolean
  restoring: boolean
  syncStops: boolean
  flags: string | undefined
  files?: readonly { path: string }[] | undefined
  retirement: RetirementCheck
}): { lines: Diagnostic[]; readable: boolean; denied: boolean } {
  const {
    root,
    scope,
    name,
    route,
    label,
    installed,
    reported,
    stopped,
    restoring,
    syncStops,
    flags,
    files,
    retirement,
  } = options

  const fail = (message: OutputLine): Diagnostic[] => [
    { ok: false, level: 'fail', file: label, message },
  ]

  try {
    checkSkillRoute(root, scope, route)
  } catch (error) {
    if (reported) return { lines: [], readable: false, denied: true }

    const changed = installed
      ? undefined
      : changedRouteMessage({
          root,
          scope,
          name,
          route,
          retirement,
          syncStops,
          flags,
        })

    if (changed !== undefined) {
      const line: Diagnostic = {
        ok: true,
        level: 'warn',
        file: label,
        message: changed,
      }

      return { lines: [line], readable: false, denied: false }
    }

    const deniedCode = accessDeniedCause(error)

    if (deniedCode !== undefined) {
      try {
        recordedRouteForms(route)
      } catch (routeError) {
        return {
          lines: fail(errorMessage(routeError)),
          readable: false,
          denied: true,
        }
      }

      return {
        lines: fail(unresolvedMessage(route.destination, deniedCode)),
        readable: false,
        denied: true,
      }
    }

    return { lines: fail(errorMessage(error)), readable: false, denied: true }
  }

  let skillFile

  try {
    if (stopped) {
      const entry = stat(route.destination)

      if (entry === undefined)
        return { lines: [], readable: false, denied: false }

      if (!entry.isDirectory()) {
        const lines = fail([
          'Expected a folder at the recorded skill copy path ',
          mark('path', portablePath(route.destination)),
          '.',
        ])

        return { lines, readable: false, denied: false }
      }
    }

    skillFile = stat(join(route.destination, 'SKILL.md'))
  } catch (error) {
    if (isAccessDenied(error)) {
      const code = (error as NodeJS.ErrnoException).code!

      if (isUnsearchableFolder(route.destination)) {
        return {
          lines: fail(unresolvedMessage(route.destination, code)),
          readable: false,
          denied: true,
        }
      }

      if (!installed) return { lines: [], readable: false, denied: false }

      return {
        lines: fail(
          syncTargetFailure({
            root,
            scope,
            name,
            requested: route.requested,
            copy: route.destination,
            files,
            unsearchable: false,
            markerError: error,
          }),
        ),
        readable: false,
        denied: true,
      }
    }

    return { lines: fail(errorMessage(error)), readable: false, denied: false }
  }

  if (!skillFile?.isFile()) {
    if (stopped || restoring)
      return { lines: [], readable: false, denied: false }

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

    return { lines: missing, readable: false, denied: false }
  }

  if (installed) {
    try {
      skillDestination(root, scope, route, skillResources(files ?? []))
    } catch (error) {
      return {
        lines: fail(
          error instanceof UnsafeDestination
            ? errorMessage(error)
            : `Skill "${name}" did not sync. ${errorMessage(error)}`,
        ),
        readable: false,
        denied: isAccessDenied(error),
      }
    }
  }

  try {
    if (installed && hasLocalEdits(route.destination, scope === 'user'))
      return {
        lines: fail(localEditsMessage(route.destination)),
        readable: true,
        denied: false,
      }

    return { lines: [], readable: true, denied: false }
  } catch (error) {
    if (isAccessDenied(error)) {
      return {
        lines: fail(`Skill "${name}" did not sync. ${errorMessage(error)}`),
        readable: false,
        denied: true,
      }
    }

    const denied = error instanceof AtlasError && error.code === 'read-refused'

    return { lines: fail(errorMessage(error)), readable: false, denied }
  }
}

function accessDeniedCause(error: unknown): string | undefined {
  let current: unknown = error

  for (let depth = 0; depth < 5 && current !== undefined; depth++) {
    if (isAccessDenied(current)) return (current as NodeJS.ErrnoException).code

    current = current instanceof Error ? current.cause : undefined
  }
}
