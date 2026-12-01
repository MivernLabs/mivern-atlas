import { type OutputPart, mark } from '../output/index.ts'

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

export function blockedRetirementAdvice(
  effect: string,
  reason: string,
  syncStops: boolean,
): OutputPart[] {
  return [
    ...afterRecordStop(syncStops),
    mark('command', 'atlas sync'),
    ` stops before it ${effect}. ${reason} Then run `,
    mark('command', 'atlas sync'),
    '.',
    ...failedSkillNote(),
  ]
}

export function syncEffect(effect: string, syncStops: boolean): OutputPart[] {
  return [
    ...afterRecordStop(syncStops),
    mark('command', 'atlas sync'),
    ` ${effect}`,
    ...failedSkillNote(),
  ]
}

function afterRecordStop(syncStops: boolean): OutputPart[] {
  return syncStops ? [...recordStopNote(), ' After you fix that record, '] : []
}
