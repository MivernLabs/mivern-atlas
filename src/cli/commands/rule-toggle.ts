import { escapeHidden } from '../../guidance/index.ts'
import { mark, symbol, toned } from '../../output/index.ts'
import { type ProjectContext, toggleRule } from '../../project/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'

export async function runRuleToggle(
  { positionals, values }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const [, action, pack, heading] = positionals

  const { result, budgets, warnings } = await toggleRule(project, {
    pack: pack!,
    heading: heading!,
    occurrence:
      values.occurrence === undefined ? undefined : Number(values.occurrence),
    enabled: action === 'enable',
    folder: values.path,
  })

  if (values.json) writeStdoutLine(JSON.stringify(result))
  else {
    const state = result.enabled ? 'enabled' : 'disabled'
    const verb = result.enabled ? 'Enabled' : 'Disabled'
    const budget = budgets.find(({ host }) => host === 'codex') ?? budgets[0]
    const path = result.file.path ?? 'Personal guidance'
    const size = number(budget?.bytes ?? result.file.bytes)
    const host = budget?.host === 'codex' ? 'Codex default' : 'Antigravity'

    const detail =
      budget && budget.files.length > 1 ? 'Codex chain, default' : host

    const summary = budget
      ? `${size} of ${number(budget.limit)} bytes (${detail})`
      : `${size} bytes`

    const label =
      escapeHidden(result.heading).replace(/[\x00-\x1f]/g, ' ') ||
      '(empty heading)'

    const occurrence =
      result.occurrence === null ? '' : ` (${result.occurrence})`

    writeStatusLines([
      toned('success', [
        mark('verb', result.changed ? verb : 'Nothing changed.'),
        ' ',
        mark('pack', result.pack),
        ` › ${label}${occurrence}`,
        result.changed
          ? ` (${number(result.bytes)} bytes)`
          : ` is already ${state}.`,
      ]),
      [
        '  ',
        mark('path', escapeHidden(path)),
        ' ',
        symbol('info'),
        ' ',
        mark('hint', summary),
      ],
    ])
  }

  const antigravity = budgets.find(
    ({ host, bytes, limit }) => host === 'antigravity' && bytes > limit,
  )

  writeStatusLines([
    ...warnings,
    ...(antigravity?.files.map(({ path }) =>
      toned('warning', [
        'Antigravity truncates ',
        mark('path', escapeHidden(path)),
        ` at its ${number(antigravity.limit)}-byte limit.`,
      ]),
    ) ?? []),
  ])
}

function number(bytes: number): string {
  return bytes.toLocaleString('en-US')
}
