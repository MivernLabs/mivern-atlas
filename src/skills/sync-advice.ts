import {
  type OutputLine,
  type OutputPart,
  mark,
  scopedCommandParts,
} from '../output/index.ts'

// Sync changes no skill file, journal or record while any selected skill
// fails to load or to plan its install. Doctor qualifies the advice it gives
// about changes sync would make, including when an uncached GitHub skill
// cannot be loaded offline.
export function failedSkillNote(): OutputPart[] {
  return [
    ' ',
    mark('command', 'atlas sync'),
    ' changes no skill while a selected skill fails to load or to plan its install.',
  ]
}

export function recordStopNote(before = ''): OutputPart[] {
  return [mark('command', 'atlas sync'), ` stops on another record${before}.`]
}

export function afterRecordStop(): OutputPart[] {
  return [...recordStopNote(), ' After you fix that record, ']
}

export function afterLoadStop(loadStop?: readonly string[]): OutputPart[] {
  if (!loadStop?.length) return []

  return loadStop.length === 1
    ? ['After you fix skill "', mark('skill', loadStop[0]!), '", ']
    : ['After you fix the skills that failed to load, ']
}

export function afterStop(options: {
  syncStops: boolean
  loadStop?: readonly string[]
}): OutputPart[] {
  if (options.syncStops) return afterRecordStop()

  return afterLoadStop(options.loadStop)
}

export function conditionalTargetAdvice(
  message: OutputLine,
  loadStop: readonly string[],
): OutputPart[] {
  const parts =
    typeof message === 'string'
      ? [message]
      : 'parts' in message
        ? message.parts
        : message

  return [
    ...afterLoadStop(loadStop),
    mark('command', 'atlas sync'),
    ' stops here. ',
    ...parts,
  ]
}

// flags are the scope flags of the doctor command. A step pasted without
// --home would act on the default home.
export function blockedRetirementAdvice(options: {
  effect: string
  reason: string
  syncStops: boolean
  loadStop?: readonly string[]
  flags: string | undefined
  next?: OutputPart[]
}): OutputPart[] {
  const { effect, reason, syncStops, loadStop, flags, next } = options
  const sentence = reason.endsWith('.') ? reason : `${reason}.`

  return [
    ...afterStop({ syncStops, loadStop }),
    mark('command', 'atlas sync'),
    ` stops before it ${effect}. ${sentence}`,
    ...(next
      ? [' ', ...next]
      : [' Then run ', ...scopedCommandParts('atlas sync', flags), '.']),
    ...failedSkillNote(),
  ]
}

// What the next sync does, as a step with the scope flags of the doctor
// command.
export function syncEffect(options: {
  effect: string
  syncStops: boolean
  loadStop?: readonly string[]
  flags: string | undefined
}): OutputPart[] {
  const { effect, syncStops, loadStop, flags } = options

  return [
    ...afterStop({ syncStops, loadStop }),
    ...scopedCommandParts('atlas sync', flags),
    ` ${effect}`,
    ...failedSkillNote(),
  ]
}
