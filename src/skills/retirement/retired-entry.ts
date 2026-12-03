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

export function retiredEntryDoctorMessage(
  retired: ReturnType<RetirementCheck['retire']>,
  syncStops: boolean,
  flags: string | undefined,
  loadStop?: readonly string[],
): OutputPart[] | undefined {
  if (!retired || retired === 'failed' || !('copy' in retired)) return

  const { copy, blocked } = retired

  if (!copy.nonFolder) return

  if (blocked) {
    return [
      `${copy.nonFolder === 'file' ? 'A file' : 'An entry'} occupies the retired skill copy path `,
      mark('path', portablePath(copy.destination)),
      '. ',
      ...blockedRetirementAdvice({
        effect: 'drops the install record',
        reason: blocked,
        syncStops,
        loadStop,
        flags,
      }),
    ]
  }

  return [
    ...afterStop({ syncStops, loadStop }),
    ...scopedCommandParts('atlas sync', flags),
    ' drops the retired skill install record and leaves',
    ...retiredEntryLocation(copy),
    ...failedSkillNote(),
  ]
}
