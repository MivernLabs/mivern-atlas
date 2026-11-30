import {
  mark,
  symbol,
  toned,
  type OutputLine,
  type OutputPart,
} from '../output/index.ts'
import { errorMessage } from '../errors/index.ts'
import { shellWord } from '../files/index.ts'
import { type SkillFailure } from '../skills/index.ts'
import { type ProjectContext, scopeFlags } from './context.ts'

export type RemovedPack = {
  readonly name: string
  readonly folder: string | undefined
  readonly manifest: string
}

// The lines after a run that wrote guidance and changed no skill, because a
// skill failed to load or plan.
export function skippedSkillLines(
  context: ProjectContext,
  failures: readonly SkillFailure[],
  removed: RemovedPack | undefined,
): OutputLine[] {
  const finish = removed === undefined ? '.' : ' to finish.'

  return [
    ...failures.map(({ name, error }) =>
      toned('error', [
        mark('verb', `Skill "${name}" did not sync. ${errorMessage(error)}`),
      ]),
    ),
    note('Atlas changed no skill in this run.'),
    ...removedLines(context, removed),
    next(['Fix the skill, then run ', ...syncCommand(context), finish]),
  ]
}

// The lines after skills.apply failed. Guidance is written, and the skill
// journals let the next sync finish the skill work.
export function unfinishedSkillLines(
  context: ProjectContext,
  error: unknown,
  removed: RemovedPack | undefined,
): OutputLine[] {
  return [
    toned('error', [mark('verb', errorMessage(error))]),
    ...(removed === undefined
      ? [note('Atlas wrote the guidance.')]
      : removedLines(context, removed)),
    next([
      'Run ',
      ...syncCommand(context),
      removed === undefined ? '.' : ' to finish.',
    ]),
  ]
}

function removedLines(
  context: ProjectContext,
  removed: RemovedPack | undefined,
): OutputLine[] {
  if (removed === undefined) return []

  const lines = [
    note(
      `Atlas saved ${removed.manifest} without ${removed.name} and wrote the guidance.`,
    ),
  ]

  const flags = scopeFlags(context)
  const folder = removed.folder === undefined ? '' : shellWord(removed.folder)

  if (flags === undefined || folder === undefined) return lines

  const path = folder === '' ? '' : ` --path ${folder}`
  const command = `atlas remove ${removed.name}${path}${flags}`

  return [
    ...lines,
    [
      '  ',
      {
        dimmed: [
          mark('command', command),
          ' now reports that the pack is not selected.',
        ],
      },
    ],
  ]
}

function syncCommand(context: ProjectContext): OutputPart[] {
  const flags = scopeFlags(context)

  return flags === undefined
    ? [mark('command', 'atlas sync'), ' with the same scope and home options']
    : [mark('command', `atlas sync${flags}`)]
}

function note(text: string): OutputLine {
  return ['  ', { dimmed: [text] }]
}

function next(parts: readonly OutputPart[]): OutputLine {
  return ['  ', symbol('next'), ' ', ...parts]
}
