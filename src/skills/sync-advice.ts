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

export function recordStopNote(): OutputPart[] {
  return [mark('command', 'atlas sync'), ' stops on another record.']
}

export function syncEffect(effect: string, syncStops: boolean): OutputPart[] {
  const deferred = syncStops
    ? [...recordStopNote(), ' After you fix that record, ']
    : []

  return [
    ...deferred,
    mark('command', 'atlas sync'),
    ` ${effect}`,
    ...failedSkillNote(),
  ]
}
