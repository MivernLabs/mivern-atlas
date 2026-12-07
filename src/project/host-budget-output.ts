import { visiblePath } from '../guidance/index.ts'
import { mark, type OutputPart } from '../output/index.ts'
import { type HostBudget } from './host-budgets.ts'

export function hostBudgetMessage(budget: HostBudget): OutputPart[] {
  const name =
    budget.host === 'codex'
      ? 'Codex guidance chain'
      : 'Antigravity guidance file'

  const source =
    budget.limitSource === 'default'
      ? ' (default)'
      : budget.limitSource === 'user-config'
        ? ' (user config)'
        : ''

  const sizes = `${formatBytes(budget.bytes)} / ${formatBytes(budget.limit)} bytes${source}`

  return [
    `${name} uses ${sizes}`,
    ...(budget.over ? [mark('verb', ' and exceeds the limit')] : []),
    '. ',
    ...budget.files.flatMap(({ path, bytes }, index) => [
      ...(index === 0 ? [] : [', ']),
      mark('path', visiblePath(path)),
      ...(budget.host === 'codex' ? [` (${formatBytes(bytes)} bytes)`] : []),
    ]),
    '.',
  ]
}

export function hostBudgetSteps(budget: HostBudget): OutputPart[][] {
  const steps: OutputPart[][] = budget.diagnostics.map(({ path, message }) => [
    mark('path', visiblePath(path)),
    ' ',
    message,
  ])

  if (budget.inheritedOverage.length > 0)
    steps.push([
      'Inherited guidance pushes the chain over the limit. ',
      ...fileParts(budget.inheritedOverage),
      '.',
    ])

  for (const {
    path,
    pack,
    heading,
    occurrence,
    bytes,
    command,
  } of budget.largestSections) {
    const name =
      occurrence === undefined ? heading : `${heading} (${occurrence})`

    const step: OutputPart[] = [
      `${formatBytes(bytes)} bytes in `,
      mark('path', visiblePath(path)),
      ', ',
      mark('pack', pack),
      ` / ${visiblePath(name)}. `,
    ]

    if (command) step.push('Run ', mark('command', command), '.')
    else
      step.push(
        'Use ',
        mark('command', 'atlas rules -i'),
        ' in the matching scope to disable this section.',
      )

    steps.push(step)
  }

  return steps
}

function fileParts(paths: readonly string[]): OutputPart[] {
  return paths.flatMap((path, index) => [
    ...(index === 0 ? [] : [', ']),
    mark('path', visiblePath(path)),
  ])
}

function formatBytes(bytes: number): string {
  return bytes.toLocaleString('en-US')
}
