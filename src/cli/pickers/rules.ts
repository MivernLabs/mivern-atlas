import { escapeHidden } from '../../guidance/index.ts'
import { mark, toned } from '../../output/index.ts'
import {
  prepareInteractiveRules,
  scopedStep,
  type ProjectContext,
} from '../../project/index.ts'
import { canPrompt, pickGrouped } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'
import { usageError } from '../usage.ts'
import { pickerTarget } from './target.ts'

export async function runInteractiveRules(
  { command, values }: Invocation,
  project: ProjectContext,
  signal: AbortSignal,
): Promise<void> {
  const folder = values.path

  const next = [
    [
      'Run ',
      ...scopedStep(project, 'atlas rules disable', folder),
      ' or ',
      ...scopedStep(project, 'atlas rules enable', folder),
      ' to change a section without prompting.',
    ],
  ]

  if (values.json)
    return usageError(
      'atlas rules -i cannot be combined with --json.',
      command,
      { next },
    )

  if (!canPrompt({ noInput: values['no-input'] }))
    return usageError(
      'atlas rules -i needs an interactive terminal.',
      command,
      { next },
    )

  const session = await prepareInteractiveRules(project, folder)

  writeStatusLines(session.warnings)

  if (session.groups.every(({ sections }) => sections.length === 0))
    return writeStatusLines([
      toned('info', 'Nothing changed. No pack sections to toggle.'),
    ])

  const title = `Choose enabled sections in ${pickerTarget(project.scope, folder && visible(folder))}`

  const groups = session.groups.map(({ pack, version, sections }) => ({
    title: `${visible(pack)} ${version}`,
    choices: sections.map((value) => {
      const { heading, occurrence, checked, locked } = value
      const name = visible(heading).trim() || '(empty heading)'
      const occurrenceLabel = occurrence === undefined ? '' : ` (${occurrence})`
      const suffix = occurrenceLabel + (locked ? ' (locked)' : '')

      return { name, suffix, value, checked, locked }
    }),
  }))

  const checked = await pickGrouped(
    {
      title,
      groups,
      summary(checked, style) {
        const { file, budgets } = session.measure(checked)

        if (budgets.length === 0)
          return style.hint(`${number(file.bytes)} bytes`)

        return budgets
          .map(({ host, bytes, limit, files }) => {
            const label =
              host === 'antigravity'
                ? 'Antigravity'
                : files.length > 1
                  ? 'Codex chain, default'
                  : 'Codex default'

            const text = `${number(bytes)} of ${number(limit)} bytes (${label})`

            return bytes > limit ? style.warning(text) : style.hint(text)
          })
          .join('\n')
      },
    },
    { signal },
  )

  signal.throwIfAborted()

  const { changed, warnings } = await session.apply(checked)

  if (changed === 0)
    return writeStatusLines([toned('info', 'Nothing changed.')])

  writeStatusLines([
    toned('success', [
      mark('verb', 'Updated'),
      ` ${changed} ${changed === 1 ? 'section' : 'sections'} and synced guidance.`,
    ]),
    ...warnings,
  ])
}

function visible(value: string): string {
  return escapeHidden(Bun.stripANSI(value)).replace(/[\x00-\x1f]/g, ' ')
}

function number(bytes: number): string {
  return bytes.toLocaleString('en-US')
}
