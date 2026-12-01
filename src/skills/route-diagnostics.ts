import { join } from 'node:path'
import { mark, type OutputLine } from '../output/index.ts'
import { type Diagnostic } from '../project/index.ts'
import { type PathValue, portablePath, stat } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { type SkillRoute, checkSkillRoute } from './routes.ts'
import { failedSkillNote, recordStopNote } from './sync-advice.ts'
import { hasLocalEdits, localEditsMessage } from './ownership.ts'
import {
  type RetirementCheck,
  changedRouteMessage,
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
// sync, and the journal's line reports the stop. readable means that the
// route and path checks passed, so doctor may read the copy's files. A copy
// with local edits is readable.
export function routeDiagnostics(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  label: string
  installed: boolean
  reported: boolean
  stopped: boolean
  syncStops: boolean
  retirement: RetirementCheck
}): { lines: Diagnostic[]; readable: boolean } {
  const {
    root,
    scope,
    name,
    route,
    label,
    installed,
    reported,
    stopped,
    syncStops,
    retirement,
  } = options

  const fail = (message: OutputLine): Diagnostic[] => [
    { ok: false, level: 'fail', file: label, message },
  ]

  try {
    checkSkillRoute(root, scope, route)
  } catch (error) {
    if (reported) return { lines: [], readable: false }

    const changed = installed
      ? undefined
      : changedRouteMessage({ root, scope, name, route, retirement, syncStops })

    if (changed !== undefined) {
      const line: Diagnostic = {
        ok: true,
        level: 'warn',
        file: label,
        message: changed,
      }

      return { lines: [line], readable: false }
    }

    return { lines: fail(errorMessage(error)), readable: false }
  }

  try {
    if (stopped) {
      const entry = stat(route.destination)

      if (entry === undefined) return { lines: [], readable: false }

      if (!entry.isDirectory()) {
        const lines = fail([
          'Expected a folder at the recorded skill copy path ',
          mark('path', portablePath(route.destination)),
          '.',
        ])

        return { lines, readable: false }
      }
    }

    if (!stat(join(route.destination, 'SKILL.md'))?.isFile()) {
      if (stopped) return { lines: [], readable: false }

      const missing = fail([
        'Skill "',
        mark('skill', name),
        '" is missing from its recorded install path. ',
        ...(syncStops
          ? recordStopNote()
          : ['Run ', mark('command', 'atlas sync'), '.', ...failedSkillNote()]),
      ])

      return { lines: missing, readable: false }
    }

    if (installed && hasLocalEdits(route.destination, scope === 'user'))
      return {
        lines: fail(localEditsMessage(route.destination)),
        readable: true,
      }

    return { lines: [], readable: true }
  } catch (error) {
    return { lines: fail(errorMessage(error)), readable: false }
  }
}
