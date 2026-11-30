import { shellWord } from '../../files/index.ts'
import { quoteHeading } from '../../guidance/index.ts'
import {
  mark,
  toned,
  type OutputLine,
  type OutputPart,
} from '../../output/index.ts'
import { type ProjectContext, scopeFlags } from '../context.ts'
import { manifestLocation } from '../manifest-file.ts'
import {
  entryHeading,
  staleSectionProblem,
  type StaleSection,
} from './stale.ts'

// The step that drops a stale entry: remove it from the disabled list of its
// root, scope or profile.
export function staleSectionFix(
  context: ProjectContext,
  stale: StaleSection,
): OutputPart[] {
  const list = `disabled[${quoteHeading(stale.pack)}]`

  const field =
    stale.folder === undefined
      ? list
      : `scopes[${quoteHeading(stale.folder)}].${list}`

  return [
    `Remove the entry from ${field} in `,
    mark('path', manifestLocation(context).label),
    '.',
  ]
}

export function staleSectionWarnings(
  context: ProjectContext,
  stale: readonly StaleSection[],
): OutputLine[] {
  return stale.map((entry) =>
    toned('warning', [
      ...(entry.folder === undefined ? [] : [mark('path', entry.folder), ': ']),
      ...staleSectionProblem(entry),
      ' ',
      ...staleSectionFix(context, entry),
    ]),
  )
}

// The command that will drop the entry once atlas rules enable exists. The
// pack comes first, options next and the heading last, after -- when it
// starts with a hyphen. Each word is quoted for a POSIX shell.
export function enableCommand(
  context: ProjectContext,
  stale: StaleSection,
): string | undefined {
  const flags = scopeFlags(context)
  const heading = entryHeading(stale)
  const { entry, folder } = stale

  const words = [
    'atlas',
    'rules',
    'enable',
    stale.pack,
    ...(typeof entry === 'string'
      ? []
      : ['--occurrence', String(entry.occurrence)]),
    ...(folder === undefined ? [] : ['--path', folder]),
  ].map(shellWord)

  const last = [...(heading.startsWith('-') ? ['--'] : []), shellWord(heading)]

  if (flags === undefined || [...words, ...last].includes(undefined))
    return undefined

  return [...words, flags.trim(), ...last].filter(Boolean).join(' ')
}
