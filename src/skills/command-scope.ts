import { type OutputPart, mark } from '../output/index.ts'
import { type SkillScope } from './state/index.ts'

// The scope a command runs in, and the flags that name that scope in a
// command Atlas prints, such as " --scope user --home /work/home". The
// project context builds the flags. They are undefined when no word on one
// line can name the home that --home named, as one that ends with a line
// break, or on Windows one that holds a character from 0x00 to 0x1F.
export type CommandScope = {
  readonly scope: SkillScope
  readonly flags: string | undefined
}

// A command that reruns Atlas in the scope of the command that prints it. A
// step pasted without --home would act on the default home.
export function scopedCommand(
  command: string,
  flags: string | undefined,
): string {
  return flags === undefined
    ? `${command} with the same scope and home options`
    : `${command}${flags}`
}

// The same step as marked output. The command stays marked when the flags
// are undefined, and the words after it ask for the same options.
export function scopedCommandParts(
  command: string,
  flags: string | undefined,
): OutputPart[] {
  return flags === undefined
    ? [mark('command', command), ' with the same scope and home options']
    : [mark('command', `${command}${flags}`)]
}
