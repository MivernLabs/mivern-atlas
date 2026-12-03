import { mark, type OutputLine } from '../../output/index.ts'
import { portablePath, type PathValue } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import {
  blockedRetirementAdvice,
  conditionalTargetAdvice,
  syncEffect,
} from '../sync-advice.ts'
import { type RetirementCheck } from './check.ts'
import { heldSourceAdvice } from './held-source-message.ts'
import { formatTargetError } from './target-errors.ts'

// What doctor says about a recorded route whose path changed, whether sync
// still installs the skill on the live route or retires this copy.
// When sync skips the copy, doctor warns that sync drops this record and
// gives any delete command for a link.
// When another target blocks a skipped route first, doctor warns that sync
// stops before it drops this record.
// When retirement planning fails, doctor fails with sync's error, after any
// advice for another target that blocks sync first.
// Returns undefined when the route still holds, when retirement cannot plan
// or has nothing to retire, or when sync does not skip the copy.
export function changedRouteOutcome(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  retirement: RetirementCheck
  syncStops: boolean
  loadStop?: readonly string[]
  flags: string | undefined
  liveDestination?: string | undefined
}): { level: 'warn' | 'fail'; message: OutputLine } | undefined {
  const {
    root,
    scope,
    name,
    route,
    retirement,
    syncStops,
    loadStop,
    flags,
    liveDestination,
  } = options

  try {
    checkSkillRoute(root, scope, route)

    return undefined
  } catch {
    // The route changed. Sync's retirement decides what happens to it.
  }

  const retired = retirement.retire(name, route.destination, route.requested)

  if (retired === undefined || retired === 'failed') return undefined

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

  if ('error' in retired) {
    const failure = formatTargetError(
      name,
      { destination: route.destination, error: retired.error },
      syncStops || Boolean(loadStop?.length),
    )

    if (retired.blocked !== undefined) {
      return {
        level: loadStop?.length ? 'warn' : 'fail',
        message: [
          ...recorded,
          ...blockedRetirementAdvice({
            effect: 'plans this retirement',
            reason: retired.blocked,
            syncStops,
            loadStop,
            flags,
          }),
          ' The next ',
          mark('command', 'atlas sync'),
          ` then fails here. ${failure}`,
        ],
      }
    }

    if (loadStop?.length) {
      return {
        level: 'warn',
        message: conditionalTargetAdvice(failure, loadStop),
      }
    }

    return { level: 'fail', message: failure }
  }

  if (!retired.copy.skip) return undefined

  const held = retired.copy.held

  if (held?.kind === 'unpinned' || held?.kind === 'selected') {
    if (retired.blocked) {
      return {
        level: 'warn',
        message: [
          ...recorded,
          ...blockedRetirementAdvice({
            effect: 'checks the old copy',
            reason: retired.blocked,
            syncStops,
            loadStop,
            flags,
            next: heldSourceAdvice(held, { flags, syncStops, oldCopy: true }),
          }),
        ],
      }
    }

    return {
      level: 'warn',
      message: [
        ...recorded,
        ...heldSourceAdvice(held, { flags, syncStops, oldCopy: false }),
      ],
    }
  }

  if (retired.blocked) {
    return {
      level: 'warn',
      message: [
        ...recorded,
        ...blockedRetirementAdvice({
          effect: 'drops this record',
          reason: retired.blocked,
          syncStops,
          loadStop,
          flags,
        }),
      ],
    }
  }

  return {
    level: 'warn',
    message: [
      ...recorded,
      ...syncEffect({
        effect: `drops this record and leaves what is at that path because ${retired.copy.skip}.`,
        syncStops,
        loadStop,
        flags,
      }),
      ...(retired.copy.advice ?? []),
    ],
  }
}
