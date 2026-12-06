import {
  mark,
  renderLine,
  symbol,
  toned,
  type OutputPart,
  type RunWithProgress,
} from '../../output/index.ts'
import { escapeHidden } from '../../guidance/index.ts'
import {
  listRules,
  type GuidanceRules,
  type ProjectContext,
} from '../../project/index.ts'
import {
  createStyle,
  visibleTerminalText,
  writeStdoutLine,
} from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'
import { runInteractiveRules } from '../pickers/rules.ts'
import { runRuleToggle } from './rule-toggle.ts'
import { runRuleProposals } from './rule-proposals.ts'

const hostNames = { codex: 'Codex', antigravity: 'Antigravity' } as const
const visibleSections = 3

export async function runRules(
  invocation: Invocation,
  project: ProjectContext,
  _started: number,
  progress: RunWithProgress,
  signal: AbortSignal,
): Promise<void> {
  const [, action] = invocation.positionals

  if (action === 'proposals' || action === 'approve' || action === 'decline')
    return runRuleProposals(action, invocation, { project, progress, signal })

  if (action === 'enable' || action === 'disable')
    return runRuleToggle(invocation, project)

  const { values } = invocation

  if (values.interactive)
    return runInteractiveRules(invocation, project, signal)

  const rules = await listRules(project, values.path)

  if (values.json) writeStdoutLine(JSON.stringify(rules, null, 2))
  else printRules(rules)
}

function printRules({ file, budgets, items }: GuidanceRules): void {
  const style = createStyle(process.stdout)

  writeStatusLines([
    [
      file.path === null
        ? 'Personal guidance'
        : mark('path', visibleTerminalText(file.path)),
      ' ',
      symbol('info'),
      ' ',
      mark('hint', byteCount(file.bytes)),
    ],
    ...budgets.flatMap(({ host, limit, bytes, files }): OutputPart[][] => {
      const destination =
        files.length > 1
          ? ' chain'
          : files[0] && files[0].path !== file.path
            ? ` (${visibleTerminalText(files[0].path)})`
            : ''

      const summary = [
        '  ',
        hostNames[host],
        destination,
        ' ',
        symbol('info'),
        ' ',
        mark(
          'hint',
          `${number(bytes)} of ${byteCount(limit)}${host === 'codex' ? ' (default)' : ''}`,
        ),
      ]

      if (files.length < 2) return [summary]

      const chain = files.flatMap(({ path }, index) => [
        index === 0 ? '    ' : ' + ',
        mark('path', visibleTerminalText(path)),
      ])

      return [summary, chain]
    }),
  ])

  if (items.length === 0)
    writeStdoutLine('\n  No authored rules or selected packs.')
  else {
    writeStdoutLine('')

    const rows: {
      parts: OutputPart[]
      bytes?: string
      unit?: 'bytes' | 'not counted'
    }[] = []

    const rule = items[0]?.kind === 'rule' ? items[0] : undefined

    if (rule) {
      rows.push({
        parts: [
          '  Rules ',
          symbol('info'),
          ' ',
          mark(
            'path',
            visibleTerminalText(rule.name.slice(0, rule.name.lastIndexOf('/'))),
          ),
        ],
      })
    }

    for (const item of items) {
      if (item.kind === 'rule') {
        rows.push({
          parts: [
            '    ',
            mark(
              'path',
              visibleTerminalText(
                item.name.slice(item.name.lastIndexOf('/') + 1),
              ),
            ),
          ],
          bytes: number(item.bytes),
          unit: 'bytes',
        })

        continue
      }

      rows.push({
        parts: ['  ', mark('pack', item.name), ' ', item.version],
        bytes: number(item.bytes),
        unit: 'bytes',
      })

      let shownEnabled = 0
      let hiddenEnabled = 0

      for (const { heading, bytes, enabled } of item.sections) {
        if (enabled && shownEnabled >= visibleSections) {
          hiddenEnabled += 1

          continue
        }

        if (enabled) shownEnabled += 1

        const label =
          escapeHidden(visibleTerminalText(heading).trim()) || '(empty heading)'

        rows.push({
          parts: [
            '    ',
            symbol(enabled ? 'ok' : 'unchecked'),
            ' ',
            enabled ? label : mark('hint', label),
          ],
          bytes: number(bytes),
          ...(enabled ? {} : { unit: 'not counted' as const }),
        })
      }

      if (hiddenEnabled > 0)
        rows.push({
          parts: ['    ', mark('hint', `... ${hiddenEnabled} more`)],
        })
    }

    const sized = rows.filter(({ bytes }) => bytes !== undefined)

    const labelWidth = sized.reduce(
      (width, { parts }) => Math.max(width, Bun.stringWidth(renderLine(parts))),
      0,
    )

    const sizeWidth = sized.reduce(
      (width, { bytes }) => Math.max(width, bytes?.length ?? 0),
      0,
    )

    for (const { parts, bytes, unit } of rows) {
      const line = renderLine(parts, style)

      if (bytes === undefined) {
        writeStdoutLine(line)

        continue
      }

      const gap = labelWidth - Bun.stringWidth(line) + 2
      const size = bytes.padStart(sizeWidth) + (unit ? ` ${unit}` : '')

      writeStdoutLine(line + ' '.repeat(gap) + style.hint(size))
    }
  }

  writeStatusLines(
    budgets
      .filter(({ bytes, limit }) => bytes > limit)
      .flatMap(({ host, limit, files }) => {
        const limitText = `${number(limit)}-byte limit.`

        if (host === 'codex') {
          return [
            toned('warning', [
              mark(
                'verb',
                `Codex truncates guidance at its default ${limitText}`,
              ),
            ]),
          ]
        }

        return files.map(({ path }) =>
          toned('warning', [
            mark('verb', 'Antigravity truncates '),
            mark('path', visibleTerminalText(path)),
            mark('verb', ` at its ${limitText}`),
          ]),
        )
      }),
  )
}

function number(bytes: number): string {
  return bytes.toLocaleString('en-US')
}

function byteCount(bytes: number): string {
  return `${number(bytes)} bytes`
}
