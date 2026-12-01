import { mark, type OutputLine } from '../../output/index.ts'
import { portablePath, type PathValue } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { syncEffect } from '../sync-advice.ts'
import { type RetirementCheck } from './check.ts'

// What doctor says about a recorded route that sync no longer installs and
// whose path changed, as when the user put a link in place of the copy.
// Sync's retirement leaves what is at that path, drops the record and gives
// the command that deletes only a link, so doctor says that instead of
// asking for a rerun. undefined means the route still holds, and the
// leftover check reports the copy.
export function changedRouteMessage(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  retirement: RetirementCheck
  syncStops: boolean
}): OutputLine | undefined {
  const { root, scope, name, route, retirement, syncStops } = options

  try {
    checkSkillRoute(root, scope, route)

    return undefined
  } catch {
    // The route changed. Sync's retirement decides what happens to it.
  }

  const retired = retirement.retire(name, route.destination)

  if (retired === undefined || retired === 'failed' || !retired.copy.skip)
    return undefined

  const recorded = [
    'The skill is no longer selected for the recorded copy at ',
    mark('path', portablePath(route.destination)),
    '. ',
  ]

  if (retired.blocked)
    return [
      ...recorded,
      mark('command', 'atlas sync'),
      ` stops before it drops the record. ${retired.blocked} Then run `,
      mark('command', 'atlas sync'),
      '.',
    ]

  return [
    ...recorded,
    ...syncEffect(
      `drops the record and leaves what is at that path because ${retired.copy.skip}.`,
      syncStops,
    ),
    ...(retired.copy.advice ?? []),
  ]
}
