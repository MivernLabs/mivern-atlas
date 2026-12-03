import { outputParts, type OutputPart } from '../output/index.ts'
import { recoveryMessage, type Recovery } from './recovery/index.ts'
import { failedSkillNote, recordStopNote, syncEffect } from './sync-advice.ts'
import { type JournalKind } from './transactions/index.ts'

export function unfinishedCleanup(
  kind: JournalKind,
  flags: string | undefined,
  syncStops: boolean,
): OutputPart[] {
  return [
    `Recorded skill ${kind} has unfinished cleanup. `,
    ...syncEffect({
      effect: 'finishes cleanup or names the entry that blocks it.',
      syncStops,
      flags,
    }),
  ]
}

export function removalJournalMessage(
  recovery: Recovery,
  flags: string | undefined,
  syncStops: boolean,
): OutputPart[] {
  if (recovery.stagingCleanupOnly) {
    const cleanup = unfinishedCleanup('removal', flags, syncStops)

    const removal = recovery.removal

    if (syncStops || (removal?.action === 'finish' && !removal.leaves))
      return cleanup

    return [...cleanup, '\n', ...removalPreview(recovery, flags)]
  }

  if (syncStops) return recordStopNote(' before it recovers this removal')

  // The preview can end with a command that must stay on its own line.
  return [...removalPreview(recovery, flags), ...failedSkillNote('\n')]
}

function removalPreview(
  recovery: Recovery,
  flags: string | undefined,
): readonly OutputPart[] {
  return outputParts(recoveryMessage(recovery, true, flags))
}
