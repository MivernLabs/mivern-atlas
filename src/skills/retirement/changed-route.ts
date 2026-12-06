import { mark, type OutputLine, type OutputPart } from '../../output/index.ts'
import { portablePath, type PathValue } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import {
  type EarlierStops,
  blockedRetirementAdvice,
  syncEffect,
} from '../sync-advice.ts'
import { sameDiskFolder } from './folder-match.ts'
import { type ChangedRetirementRoute } from './route.ts'
import { type RetirementCheck } from './check.ts'
import { heldSourceAdvice } from './held-source-message.ts'
import { targetDiagnosticMessage } from './target-errors.ts'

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
      ...targetDiagnosticMessage(
        name,
        { destination: route.destination, error: retired.error },
        targetAdvice.conditional,
      ),
      requested: route.requested,
    }
  }

  const { copy, blocked } = retired

  if (!copy.skip || copy.changedRoute === undefined) return undefined

  const { copyPath } = copy.changedRoute

  const sameCopy =
    liveDestination !== undefined &&
    typeof copyPath === 'string' &&
    sameDiskFolder(liveDestination, copyPath)

  const recorded: OutputPart[] = []

  if (liveDestination !== undefined && !sameCopy) {
    recorded.push(
      'The selected host path for skill "',
      mark('skill', name),
      '" now resolves to ',
      mark('path', portablePath(liveDestination)),
      '. ',
    )
  } else if (liveDestination === undefined) {
    recorded.push('The skill is no longer selected for this host route. ')
  }

  const location = changedRouteLocation(copy.changedRoute)

  if (location.length > 0) recorded.push(...location, ' ')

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
        effect: `drops this record because ${copy.skip}.`,
        earlier: last,
        flags,
      }),
      ...(copy.advice ?? []),
    ],
  }
}

export function changedRouteLocation({
  copyPath,
  linkPath,
}: ChangedRetirementRoute): OutputPart[] {
  const location: OutputPart[] = []

  if (copyPath === null) {
    location.push('Atlas can no longer reach the recorded skill copy.')
  } else if (copyPath !== undefined) {
    location.push(
      'Atlas found the recorded copy at ',
      mark('path', portablePath(copyPath)),
      '.',
    )
  }

  if (linkPath !== undefined) {
    if (location.length > 0) location.push(' ')

    location.push(
      'A link occupies the recorded path ',
      mark('path', portablePath(linkPath)),
      '.',
    )
  }

  return location
}
