import { type OutputPart, mark } from '../output/index.ts'

// Sync changes no skill file, journal or record while any selected skill
// fails to load or to plan its install. Doctor cannot load skills, so it
// adds this sentence to each line that says sync recovers, finishes or
// reinstalls a copy.
export function failedSkillNote(): OutputPart[] {
  return [
    ' ',
    mark('command', 'atlas sync'),
    ' changes no skill while a selected skill fails to load or to plan its install.',
  ]
}
