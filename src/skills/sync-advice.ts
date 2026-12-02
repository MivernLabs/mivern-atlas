import { type OutputPart, mark } from '../output/index.ts'
import { scopedCommandParts } from './command-scope.ts'

// Sync changes no skill file, journal or record while any selected skill
// fails to load or to plan its install. Doctor cannot load skills, so it
// qualifies the advice it gives about changes sync would make.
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

// flags are the scope flags of the doctor command. A step pasted without
// --home would act on the default home.
export function blockedRetirementAdvice(options: {
  effect: string
  reason: string
  syncStops: boolean
  flags: string | undefined
}): OutputPart[] {
  const { effect, reason, syncStops, flags } = options

  return [
    ...afterRecordStop(syncStops),
    mark('command', 'atlas sync'),
    ` stops before it ${effect}. ${reason} Then run `,
    ...scopedCommandParts('atlas sync', flags),
    '.',
    ...failedSkillNote(),
  ]
}

// What the next sync does, as a step with the scope flags of the doctor
// command.
export function syncEffect(
  effect: string,
  syncStops: boolean,
  flags: string | undefined,
): OutputPart[] {
  return [
    ...afterRecordStop(syncStops),
    ...scopedCommandParts('atlas sync', flags),
    ` ${effect}`,
    ...failedSkillNote(),
  ]
}

function afterRecordStop(syncStops: boolean): OutputPart[] {
  return syncStops ? [...recordStopNote(), ' After you fix that record, '] : []
}
