import { type OutputPart } from '../../output/index.ts'
import { type HeldSource } from '../kept-copy.ts'
import {
  SourceFolders,
  knownSourceAt,
  knownSourceHoldText,
} from '../source-holders.ts'
import { unpinnedSourceAdvice, unpinnedSourceAt } from '../unpinned-sources.ts'
import { blockedRetirementAdvice } from '../sync-advice.ts'
import { type ObsoleteCopy } from './retire.ts'

export type HeldOtherSource = Extract<
  HeldSource,
  { kind: 'unpinned' | 'selected' }
>

export function heldSourceAdvice(
  held: HeldOtherSource,
  options: {
    flags: string | undefined
    syncStops: boolean
    oldCopy: boolean
  },
): OutputPart[] {
  const { flags, syncStops, oldCopy } = options

  switch (held.kind) {
    case 'unpinned':
      return unpinnedSourceAdvice(
        held.sources,
        flags,
        oldCopy ? { oldCopy: true } : { syncStops },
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
  blocked: string | undefined
  syncStops: boolean
  loadStop?: readonly string[]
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
    syncStops,
    loadStop,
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
        reason: blocked,
        syncStops,
        loadStop,
        flags,
        next: heldSourceAdvice(heldOther, { flags, syncStops, oldCopy: true }),
      }),
    ]
  }

  return [
    ...prefix,
    ...issue,
    ' ',
    ...(pending ? ['This copy has a recorded removal. '] : []),
    ...heldSourceAdvice(heldOther, { flags, syncStops, oldCopy: false }),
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
