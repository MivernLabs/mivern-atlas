import { type OutputPart } from '../../output/index.ts'
import { type HeldSource } from '../kept-copy.ts'
import {
  SourceFolders,
  knownSourceAt,
  knownSourceHoldText,
} from '../source-holders.ts'
import { unpinnedSourceAdvice, unpinnedSourceAt } from '../unpinned-sources.ts'
import {
  type EarlierStops,
  afterStop,
  blockedRetirementAdvice,
} from '../sync-advice.ts'
import { type ObsoleteCopy } from './retire.ts'

export type HeldOtherSource = Extract<
  HeldSource,
  { kind: 'unpinned' | 'selected' }
>

// earlier is the stop sync reaches before it retires the copy.
export function heldSourceAdvice(
  held: HeldOtherSource,
  options: {
    flags: string | undefined
    earlier: string | undefined
    oldCopy: boolean
  },
): OutputPart[] {
  const { flags, earlier, oldCopy } = options

  switch (held.kind) {
    case 'unpinned':
      return unpinnedSourceAdvice(
        held.sources,
        flags,
        oldCopy ? { oldCopy: true } : { after: afterStop(earlier) },
      )
    case 'selected':
      return [knownSourceHoldText(held.match, { oldCopy })]
  }
}

export function retiringHeldSourceMessage(options: {
  copy: string
  retirement: ObsoleteCopy | undefined
  sources: SourceFolders | undefined
  prefix: OutputPart[]
  issue: OutputPart[]
  pending: boolean
  blocked: { message: string; requested: string } | undefined
  earlier: EarlierStops
  flags: string | undefined
}): OutputPart[] | undefined {
  const {
    copy,
    retirement,
    sources,
    prefix,
    issue,
    pending,
    blocked,
    earlier,
    flags,
  } = options

  const unpinned =
    retirement?.held?.kind === 'unpinned'
      ? retirement.held.sources
      : unpinnedSourceAt(copy, sources ?? new SourceFolders())

  const heldOther: HeldOtherSource | undefined =
    unpinned.length > 0
      ? { kind: 'unpinned', sources: unpinned }
      : retirement?.held?.kind === 'selected'
        ? retirement.held
        : undefined

  if (!heldOther) return undefined

  if (blocked !== undefined) {
    return [
      ...prefix,
      ...issue,
      ' ',
      ...blockedRetirementAdvice({
        effect: 'checks the old copy',
        reason: blocked.message,
        earlier: earlier.last,
        flags,
        next: heldSourceAdvice(heldOther, {
          flags,
          earlier: undefined,
          oldCopy: true,
        }),
      }),
    ]
  }

  return [
    ...prefix,
    ...issue,
    ' ',
    ...(pending ? ['This copy has a recorded removal. '] : []),
    ...heldSourceAdvice(heldOther, {
      flags,
      earlier: earlier.beforePlanning,
      oldCopy: false,
    }),
  ]
}

export function unselectedHeldSourceMessage(options: {
  copy: string
  sources: SourceFolders | undefined
  unselected: OutputPart[]
  issue: OutputPart[]
}): OutputPart[] | undefined {
  const { copy, sources, unselected, issue } = options
  const known = sources && knownSourceAt(copy, sources)

  if (known === undefined) return undefined

  return [...unselected, ...issue, ' ', knownSourceHoldText(known)]
}
