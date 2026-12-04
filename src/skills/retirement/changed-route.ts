import { mark, type OutputLine } from '../../output/index.ts'
import { portablePath, type PathValue } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import {
  type EarlierStops,
  blockedRetirementAdvice,
  syncEffect,
} from '../sync-advice.ts'
import { type RetirementCheck } from './check.ts'
import { heldSourceAdvice } from './held-source-message.ts'
import { formatTargetError } from './target-errors.ts'

// What doctor says about a recorded route whose path changed, whether sync
// still installs the skill on the live route or retires this copy.
// When retirement planning fails, the stop gives sync's error for the
// route sync rejects. Otherwise advice says what sync does with the copy
// once it passes every stop. Sync drops this record and gives any delete
// command for a link, or keeps a copy that holds another skill's source.
// earlier holds the stops sync reaches before that.
// Returns undefined when the route still holds, when retirement cannot plan
// or has nothing to retire, or when sync does not skip the copy.
export function changedRouteOutcome(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  retirement: RetirementCheck
  flags: string | undefined
  liveDestination?: string | undefined
}):
  | { level: 'fail'; message: OutputLine; requested: string }
  | { level: 'warn'; advice: (earlier: EarlierStops) => OutputLine }
  | undefined {
  const { root, scope, name, route, retirement, flags, liveDestination } =
    options

  const { targetAdvice } = retirement

  try {
    checkSkillRoute(root, scope, route)

    return undefined
  } catch {
    // The route changed. Sync's retirement decides what happens to it.
  }

  const retired = retirement.retire(name, route.destination, route.requested)

  if (retired === undefined || retired === 'failed') return undefined

  if ('error' in retired) {
    return {
      level: 'fail',
      message: formatTargetError(
        name,
        { destination: route.destination, error: retired.error },
        targetAdvice.conditional,
      ),
      requested: route.requested,
    }
  }

  const recorded =
    liveDestination !== undefined
      ? [
          'The selected host path for skill "',
          mark('skill', name),
          '" now resolves to ',
          mark('path', portablePath(liveDestination)),
          ' instead of the recorded copy at ',
          mark('path', portablePath(route.destination)),
          '. ',
        ]
      : [
          'The skill is no longer selected for the recorded copy at ',
          mark('path', portablePath(route.destination)),
          '. ',
        ]

  if (!retired.copy.skip) return undefined

  const { copy, blocked } = retired
  const held = copy.held

  if (held?.kind === 'unpinned' || held?.kind === 'selected') {
    if (blocked) {
      return {
        level: 'warn',
        advice: ({ last }) => [
          ...recorded,
          ...blockedRetirementAdvice({
            effect: 'checks the old copy',
            reason: blocked.message,
            earlier: last,
            flags,
            next: heldSourceAdvice(held, {
              flags,
              earlier: undefined,
              oldCopy: true,
            }),
          }),
        ],
      }
    }

    return {
      level: 'warn',
      advice: ({ beforePlanning }) => [
        ...recorded,
        ...heldSourceAdvice(held, {
          flags,
          earlier: beforePlanning,
          oldCopy: false,
        }),
      ],
    }
  }

  if (blocked) {
    return {
      level: 'warn',
      advice: ({ last }) => [
        ...recorded,
        ...blockedRetirementAdvice({
          effect: 'drops this record',
          reason: blocked.message,
          earlier: last,
          flags,
        }),
      ],
    }
  }

  return {
    level: 'warn',
    advice: ({ last }) => [
      ...recorded,
      ...syncEffect({
        effect: `drops this record and leaves what is at that path because ${copy.skip}.`,
        earlier: last,
        flags,
      }),
      ...(copy.advice ?? []),
    ],
  }
}
