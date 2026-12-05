import {
  mark,
  symbol,
  toned,
  type OutputLine,
  type OutputPart,
} from '../output/index.ts'
import { AtlasError, errorMessage } from '../errors/index.ts'
import {
  BlockedSkillCopy,
  SkillMarkerStop,
  SkillLineEndingError,
  formatSkillFailure,
  skillFailurePrefix,
  type SkillFailure,
} from '../skills/index.ts'
import { type ProjectContext, pathFlag, scopeFlags } from './context.ts'

export type RemovedPack = {
  readonly name: string
  readonly folder: string | undefined
  readonly manifest: string
}

// The lines after a run that changed no skill because a skill failed to load
// or plan. A real run wrote the guidance first.
export function skippedSkillLines(
  context: ProjectContext,
  failures: readonly SkillFailure[],
  removed: RemovedPack | undefined,
  options: {
    platform?: NodeJS.Platform
    unreadablePaths?: Iterable<string>
  } = {},
): OutputLine[] {
  const { platform = process.platform, unreadablePaths = [] } = options

  return [
    ...failures.flatMap((failure) =>
      failure.message
        ? [toned('error', formatSkillFailure(failure))]
        : errorLines(skillFailurePrefix(failure), failure.error),
    ),
    ...Array.from(unreadablePaths, (message) => toned('error', message)),
    note('Atlas changed no skill in this run.'),
    ...removedLines(context, removed, platform),
    ...(failures.some(
      ({ error, message }) =>
        message === undefined &&
        !(
          error instanceof BlockedSkillCopy ||
          error instanceof SkillMarkerStop ||
          error instanceof SkillLineEndingError
        ),
    )
      ? [
          next([
            'Fix the skill, then run ',
            ...syncCommand(context, removed, platform),
          ]),
        ]
      : []),
  ]
}

// The lines after skills.apply failed. Guidance is written, and the skill
// journals let the next sync finish the skill work.
export function unfinishedSkillLines(
  context: ProjectContext,
  error: unknown,
  removed: RemovedPack | undefined,
  platform: NodeJS.Platform = process.platform,
): OutputLine[] {
  return [
    ...errorLines('', error),
    ...(removed === undefined
      ? [note('Atlas wrote the guidance.')]
      : removedLines(context, removed, platform)),
    next(['Run ', ...syncCommand(context, removed, platform)]),
  ]
}

// An Atlas error keeps its own reason and next steps, such as the reset time
// and token advice of a GitHub rate limit.
function errorLines(prefix: string, error: unknown): OutputLine[] {
  if (!(error instanceof AtlasError))
    return [toned('error', [mark('verb', prefix + errorMessage(error))])]

  return [
    toned('error', [mark('verb', prefix + error.what)]),
    ...(error.why === undefined ? [] : [note(error.why)]),
    ...error.details.map(note),
    ...error.next.map((line) => next(typeof line === 'string' ? [line] : line)),
  ]
}

function removedLines(
  context: ProjectContext,
  removed: RemovedPack | undefined,
  platform: NodeJS.Platform,
): OutputLine[] {
  if (removed === undefined) return []

  const saved = note(
    `Atlas saved ${removed.manifest} without ${removed.name} and wrote the guidance.`,
  )

  const command = removeCommand(context, removed, platform)

  if (command === undefined) return [saved]

  return [
    saved,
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

// Undefined when no command on one line can name the scope or the folder.
function removeCommand(
  context: ProjectContext,
  removed: RemovedPack,
  platform: NodeJS.Platform,
): string | undefined {
  const flags = scopeFlags(context, platform)

  if (flags === undefined) return undefined
  if (removed.folder === undefined)
    return `atlas remove ${removed.name}${flags}`

  const path = pathFlag(removed.folder, platform)

  if (path === undefined) return undefined

  return `atlas remove ${removed.name}${path}${flags}`
}

function syncCommand(
  context: ProjectContext,
  removed: RemovedPack | undefined,
  platform: NodeJS.Platform,
): OutputPart[] {
  const flags = scopeFlags(context, platform)
  const finish = removed === undefined ? '.' : ' to finish.'

  return flags === undefined
    ? [
        mark('command', 'atlas sync'),
        ' with the same scope and home options',
        finish,
      ]
    : [mark('command', `atlas sync${flags}`), finish]
}

function note(text: string): OutputLine {
  return ['  ', { dimmed: [text] }]
}

function next(parts: readonly OutputPart[]): OutputLine {
  return ['  ', symbol('next'), ' ', ...parts]
}
