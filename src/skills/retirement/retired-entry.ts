import { portablePath } from '../../files/index.ts'
import {
  mark,
  scopedCommandParts,
  type OutputPart,
} from '../../output/index.ts'
import {
  afterStop,
  blockedRetirementAdvice,
  failedSkillNote,
  syncEffect,
} from '../sync-advice.ts'
import { type RetirementCheck } from './check.ts'
import { type ObsoleteCopy } from './retire.ts'

export function retiredEntryMessage(
  copy: ObsoleteCopy,
  tense: 'past' | 'preview',
): OutputPart[] {
  return [
    tense === 'past' ? 'Dropped' : 'Would drop',
    ' the retired skill install record and ',
    tense === 'past' ? 'left' : 'leave',
    ...retiredEntryLocation(copy),
  ]
}

function retiredEntryLocation(copy: ObsoleteCopy): OutputPart[] {
  return [
    ` the ${copy.nonFolder} at `,
    mark('path', portablePath(copy.destination)),
    ' in place.',
  ]
}

// earlier is the stop sync reaches before it retires the copy.
export function retiredEntryDoctorMessage(
  retired: ReturnType<RetirementCheck['retire']>,
  options: { earlier: string | undefined; flags: string | undefined },
): OutputPart[] | undefined {
  if (!retired || retired === 'failed' || !('copy' in retired)) return

  const { copy, blocked } = retired

  if (!copy.nonFolder) {
    const effect = copy.removable
      ? 'removes the retired skill folder'
      : copy.keepRecord
        ? 'keeps the retired skill install record and leaves the folder in place'
        : 'drops the retired skill install record and leaves the folder in place'

    return blocked
      ? blockedRetirementAdvice({
          ...options,
          effect,
          reason: blocked.message,
        })
      : syncEffect({ ...options, effect: `${effect}.` })
  }

  if (blocked) {
    return [
      `${copy.nonFolder === 'file' ? 'A file' : 'An entry'} occupies the retired skill copy path `,
      mark('path', portablePath(copy.destination)),
      '. ',
      ...blockedRetirementAdvice({
        effect: 'drops the install record',
        reason: blocked.message,
        ...options,
      }),
    ]
  }

  return [
    ...afterStop(options.earlier),
    ...scopedCommandParts('atlas sync', options.flags),
    ' drops the retired skill install record and leaves',
    ...retiredEntryLocation(copy),
    ...failedSkillNote(),
  ]
}
