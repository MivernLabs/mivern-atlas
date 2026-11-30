import {
  mark,
  renderLine,
  toned,
  type OutputLine,
  type RunWithProgress,
} from '../../output/index.ts'
import {
  disabledChangeNotes,
  packSectionChanges,
  packChangeSummary,
  packVersionRows,
  prepareInteractiveUpdate,
  versionBump,
  type PackUpdate,
  type ProjectContext,
} from '../../project/index.ts'
import {
  canPrompt,
  createStyle,
  pick,
  pickerGroup,
  pickerRow,
  terminalSymbols,
  type PickerConfig,
} from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeProjectReport } from '../operation-report.ts'
import { writeStatusLines } from '../status.ts'
import { usageError } from '../usage.ts'
import { pickerTarget } from './target.ts'

const current = toned(
  'info',
  'Selected packs are current in the configured sources.',
)

export async function runInteractiveUpdate(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
  signal: AbortSignal,
): Promise<void> {
  if (values.json)
    return usageError(
      'atlas update -i cannot be combined with --json.',
      command,
      {
        next: [
          [
            'Run ',
            mark('command', 'atlas update --dry-run --json'),
            ' to preview updates as JSON.',
          ],
        ],
      },
    )

  if (!canPrompt({ noInput: values['no-input'] }))
    return usageError(
      'atlas update -i needs an interactive terminal.',
      command,
      {
        next: [
          [
            'Run ',
            mark('command', 'atlas update'),
            ' to update every pack, or ',
            mark('command', 'atlas update core typescript'),
            ' to update some.',
          ],
        ],
      },
    )

  if (values['dry-run'])
    return usageError(
      'Use either --interactive or --dry-run with atlas update.',
      command,
      {
        next: [
          [
            'Run ',
            mark('command', 'atlas update --dry-run'),
            ' to preview updates without applying them.',
          ],
        ],
      },
    )

  const folder = values.path

  const session = await progress((onProgress) =>
    prepareInteractiveUpdate(
      { ...project, onProgress },
      { names: positionals.slice(1), folder },
    ),
  )

  if (session.updates.length === 0) return writeStatusLines([current])

  const style = createStyle(process.stderr)
  const title = `Choose pack pins to update in ${pickerTarget(project.scope, folder)}`

  const chosen = new Set(
    await pick(updatePicker(title, session.updates, style, project.scope), {
      signal,
    }),
  )

  signal.throwIfAborted()

  const report = await progress((onProgress) =>
    session.apply(chosen, onProgress),
  )

  const held = heldBackLines(
    session.updates.filter((update) => !chosen.has(update)),
  )

  if (!report)
    return writeStatusLines([toned('info', 'No pack pins updated.'), ...held])

  const status = toned('success', [
    mark('verb', 'Updated'),
    ` ${chosen.size} pack ${chosen.size === 1 ? 'pin' : 'pins'} and synced guidance.`,
  ])

  writeProjectReport(
    {
      ...report,
      lines: [
        status,
        ...packVersionRows([...chosen]).map(({ parts }) => parts),
        ...held,
        ...report.lines,
      ],
    },
    started,
  )
}

type UpdateChoice = PackUpdate & { source: string }

export function updatePicker(
  message: string,
  updates: readonly UpdateChoice[],
  style: ReturnType<typeof createStyle>,
  scope: ProjectContext['scope'],
): PickerConfig<UpdateChoice> {
  const rows = packVersionRows(
    updates.map((update) => ({ ...update, folder: undefined })),
  )

  const groups = Map.groupBy(updates.entries(), ([, { folder }]) => folder)
  const choices: PickerConfig<UpdateChoice>['choices'][number][] = []

  for (const [folder, group] of groups) {
    const title =
      folder === undefined
        ? scope === 'project'
          ? 'Project root'
          : 'Personal profile'
        : `Scope ${folder}`

    choices.push(pickerGroup(title))

    for (const [index, value] of group) {
      const { before, after } = value
      const { parts, version, gap } = rows[index]!
      const bump = versionBump(before.version, after.version)!
      const versionRow = renderLine(parts, style).trimStart()
      const label = versionRow + gap + bump

      const detail =
        ' '.repeat(7 - bump.length) +
        renderLine(packChangeSummary(before.markdown, after.markdown), style)

      choices.push({
        value,
        name: pickerRow(label, detail, {
          name: style.pack(before.name),
          version: renderLine(version, style),
          bump,
        }),
        checked: bump !== 'major',
        description: updateDetail(value, style),
      })
    }
  }

  return { message, action: 'update', choices }
}

function updateDetail(
  { before, after, source, disabled }: UpdateChoice,
  style: ReturnType<typeof createStyle>,
): string {
  const { next, info } = terminalSymbols()

  const { added, removed, changed } = packSectionChanges(
    before.markdown,
    after.markdown,
  )

  const lines = [
    `  ${before.name} ${before.version} ${next} ${after.version} ${info} ${source === 'atlas' ? 'bundled' : source}`,
  ]

  for (const [sign, titles] of [
    ['+', added],
    ['-', removed],
    ['~', changed],
  ] as const) {
    if (titles.length === 0) continue

    const names = titles
      .slice(0, 2)
      .map((title) => Bun.stripANSI(title).replace(/[\p{Cc}\p{Cf}]/gu, ''))

    const remaining = titles.length - names.length

    lines.push(
      `    ${sign} ${names.join(', ')}${remaining > 0 ? ` and ${remaining} more` : ''}`,
    )
  }

  for (const note of disabledChangeNotes(after, disabled))
    lines.push(`    ${renderLine(note, style)}`)

  return lines.join('\n')
}

function heldBackLines(updates: readonly PackUpdate[]): OutputLine[] {
  return updates.map(({ before, after, folder }) => [
    '  ',
    mark('hint', 'Held back'),
    '  ',
    ...(folder === undefined ? [] : [mark('path', folder), '/']),
    mark('pack', before.name),
    ` ${before.version} (${after.version} available, ${versionBump(before.version, after.version)})`,
  ])
}
