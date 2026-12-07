import { dirname } from 'node:path'
import { visiblePath } from '../../guidance/index.ts'
import { mark, type OutputPart } from '../../output/index.ts'
import { scopedStep, type ProjectContext } from '../context.ts'
import { type HostBudget } from './measure.ts'

export function hostBudgetMessage(
  budget: HostBudget,
  format: 'sync' | 'doctor',
): OutputPart[] {
  if (budget.status === 'disabled')
    return ['Codex loads no project instructions with a 0-byte budget.']
  if (budget.status === 'unreadable')
    return ['Codex guidance chain could not be measured.']

  const source =
    budget.limitSource === 'default'
      ? ' (default)'
      : budget.limitSource === 'user-config'
        ? ' (user config)'
        : ''

  const sizes = `${formatBytes(budget.bytes)} / ${formatBytes(budget.limit)} bytes${source}`

  const ending: OutputPart[] = [
    ...(budget.over ? [mark('verb', ' and exceeds the limit')] : []),
    '.',
  ]

  if (budget.host === 'antigravity')
    return [
      'Antigravity guidance file',
      ...(format === 'sync'
        ? [' ', mark('path', visiblePath(budget.path))]
        : []),
      ` uses ${sizes}`,
      ...ending,
    ]

  return [
    `Codex guidance chain uses ${sizes}`,
    ...ending,
    ...(budget.files.length
      ? [
          ' Atlas measured ',
          ...budget.files.flatMap(({ path, bytes }, index) => [
            ...(index === 0 ? [] : [', ']),
            mark('path', visiblePath(path)),
            ` (${formatBytes(bytes)} bytes)`,
          ]),
          '.',
        ]
      : []),
  ]
}

export function hostBudgetSteps(
  context: ProjectContext,
  budget: HostBudget,
): OutputPart[][] {
  const steps: OutputPart[][] = budget.diagnostics.map(({ path, message }) => [
    'Atlas checked ',
    mark('path', visiblePath(path)),
    '. ',
    message,
  ])

  if (budget.inheritedOverage.length > 0)
    steps.push([
      'The chain exceeds the limit because it includes ',
      ...budget.inheritedOverage.flatMap((path, index) => [
        ...(index === 0 ? [] : [', ']),
        mark('path', visiblePath(path)),
      ]),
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
      'The section ',
      mark('pack', visiblePath(name)),
      ' from pack ',
      mark('pack', pack),
      ` uses ${formatBytes(bytes)} bytes in `,
      mark('path', visiblePath(path)),
      '. ',
    ]

    if (command) step.push('Run ', mark('command', command), '.')
    else {
      const folder = dirname(path)

      const scope =
        context.scope === 'project' && folder !== '.' ? folder : undefined

      step.push(
        'Run ',
        ...scopedStep(context, 'atlas rules -i', scope),
        ' to disable this section.',
      )
    }

    steps.push(step)
  }

  return steps
}

function formatBytes(bytes: number): string {
  return bytes.toLocaleString('en-US')
}
