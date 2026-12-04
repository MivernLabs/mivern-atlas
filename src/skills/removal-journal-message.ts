import {
  outputParts,
  scopedCommandParts,
  type OutputPart,
} from '../output/index.ts'
import { recoveryMessage, type Recovery } from './recovery/index.ts'
import { afterStop, failedSkillNote, syncEffect } from './sync-advice.ts'
import { type JournalKind } from './transactions/index.ts'

// earlier is the stop sync reaches before it recovers journals.
export function unfinishedCleanup(
  kind: JournalKind,
  flags: string | undefined,
  earlier: string | undefined,
): OutputPart[] {
  return [
    `Recorded skill ${kind} has unfinished cleanup. `,
    ...syncEffect({
      effect: 'finishes cleanup or names the entry that blocks it.',
      earlier,
      flags,
    }),
  ]
}

export function removalJournalMessage(
  recovery: Recovery,
  flags: string | undefined,
  earlier: string | undefined,
): OutputPart[] {
  if (recovery.stagingCleanupOnly) {
    const cleanup = unfinishedCleanup('removal', flags, earlier)

    const removal = recovery.removal

    if (
      earlier !== undefined ||
      (removal?.action === 'finish' && !removal.leaves)
    )
      return cleanup

    return [...cleanup, '\n', ...removalPreview(recovery, flags)]
  }

  // The preview describes a sync that nothing stops.
  if (earlier !== undefined) {
    return [
      ...afterStop(earlier),
      ...scopedCommandParts('atlas sync', flags),
      ' recovers this removal.',
      ...failedSkillNote(),
    ]
  }

  // The preview can end with a command that must stay on its own line.
  return [...removalPreview(recovery, flags), ...failedSkillNote('\n')]
}

function removalPreview(
  recovery: Recovery,
  flags: string | undefined,
): readonly OutputPart[] {
  return outputParts(recoveryMessage(recovery, true, flags))
}
