import { mark, type OutputLine } from '../../output/index.ts'
import { portablePath, type PathValue } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { unpinnedSourceAdvice } from '../unpinned-sources.ts'
import { blockedRetirementAdvice, syncEffect } from '../sync-advice.ts'
import { type RetirementCheck } from './check.ts'
import { formatTargetError } from './target-errors.ts'

// What doctor says about a recorded route that sync no longer installs and
// whose path changed, as when the user put a link in place of the copy.
// When sync skips the copy, doctor warns that sync drops this record and
// gives any delete command for a link.
// When another target blocks a skipped route first, doctor warns that sync
// stops before it drops this record.
// When retirement planning fails, doctor fails with sync's error, after any
// advice for another target that blocks sync first.
// undefined means the route still holds, so the leftover check reports the copy.
export function changedRouteOutcome(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  retirement: RetirementCheck
  syncStops: boolean
  flags: string | undefined
}): { level: 'warn' | 'fail'; message: OutputLine } | undefined {
  const { root, scope, name, route, retirement, syncStops, flags } = options

  try {
    checkSkillRoute(root, scope, route)

    return undefined
  } catch {
    // The route changed. Sync's retirement decides what happens to it.
  }

  const retired = retirement.retire(name, route.destination)

  if (retired === undefined || retired === 'failed') return undefined

  const recorded = [
    'The skill is no longer selected for the recorded copy at ',
    mark('path', portablePath(route.destination)),
    '. ',
  ]

  if ('error' in retired) {
    const failure = formatTargetError(
      name,
      { destination: route.destination, error: retired.error },
      syncStops,
    )

    if (retired.blocked !== undefined) {
      return {
        level: 'fail',
        message: [
          ...recorded,
          ...blockedRetirementAdvice({
            effect: 'plans this retirement',
            reason: retired.blocked,
            syncStops,
            flags,
          }),
          ' The next ',
          mark('command', 'atlas sync'),
          ` then fails here. ${failure}`,
        ],
      }
    }

    return { level: 'fail', message: failure }
  }

  if (!retired.copy.skip) return undefined

  const unpinned = retired.copy.unpinnedSources ?? []

  if (retired.blocked) {
    return {
      level: 'warn',
      message: [
        ...recorded,
        ...blockedRetirementAdvice({
          effect: unpinned.length ? 'checks the old copy' : 'drops this record',
          reason: retired.blocked,
          syncStops,
          flags,
          next: unpinned.length
            ? unpinnedSourceAdvice(unpinned, flags, { oldCopy: true })
            : undefined,
        }),
      ],
    }
  }

  if (unpinned.length > 0) {
    return {
      level: 'warn',
      message: [
        ...recorded,
        ...unpinnedSourceAdvice(unpinned, flags, { syncStops }),
      ],
    }
  }

  return {
    level: 'warn',
    message: [
      ...recorded,
      ...syncEffect(
        `drops this record and leaves what is at that path because ${retired.copy.skip}.`,
        syncStops,
        flags,
      ),
      ...(retired.copy.advice ?? []),
    ],
  }
}
