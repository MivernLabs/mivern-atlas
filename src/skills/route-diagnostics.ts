import { join } from 'node:path'
import { mark, type OutputLine } from '../output/index.ts'
import { type Diagnostic } from '../project/index.ts'
import { type PathValue, stat } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { type SkillRoute, checkSkillRoute } from './routes.ts'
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
export function routeDiagnostics(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  label: string
  installed: boolean
  reported: boolean
  retirement: RetirementCheck
}): Diagnostic[] {
  const { root, scope, name, route, label, installed, reported, retirement } =
    options

  const fail = (message: OutputLine): Diagnostic[] => [
    { ok: false, level: 'fail', file: label, message },
  ]

  try {
    checkSkillRoute(root, scope, route)
  } catch (error) {
    if (reported) return []

    const changed = installed
      ? undefined
      : changedRouteMessage({ root, scope, name, route, retirement })

    if (changed !== undefined)
      return [{ ok: true, level: 'warn', file: label, message: changed }]

    return fail(errorMessage(error))
  }

  try {
    if (!stat(join(route.destination, 'SKILL.md'))?.isFile())
      return fail([
        'Skill "',
        mark('skill', name),
        '" is missing from its recorded install path. Run ',
        mark('command', 'atlas sync'),
        '.',
      ])

    if (installed && hasLocalEdits(route.destination, scope === 'user'))
      return fail(localEditsMessage(route.destination))

    return []
  } catch (error) {
    return fail(errorMessage(error))
  }
}
