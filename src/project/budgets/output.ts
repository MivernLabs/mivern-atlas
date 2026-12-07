import { dirname } from 'node:path'
import { rulesLabel, visiblePath } from '../../guidance/index.ts'
import {
  mark,
  scopedCommandParts,
  type OutputPart,
} from '../../output/index.ts'
import { scopedStep, scopeFlags, type ProjectContext } from '../context.ts'
import { type GuidanceDiagnostic } from '../guidance-read.ts'
import { type HostBudget } from './measure.ts'

export const unreadableCodexMessage =
  'Atlas could not measure the Codex guidance chain.'

const pathList = new Intl.ListFormat('en-US', { type: 'conjunction' })

export function hostBudgetMessage(
  budget: HostBudget,
  format: 'sync' | 'doctor',
): OutputPart[] {
  if (budget.status === 'disabled')
    return ['Codex loads no project instructions with a 0-byte budget.']
  if (budget.status === 'unreadable') return [unreadableCodexMessage]

  const source =
    budget.limitSource === 'default'
      ? ' (default)'
      : budget.limitSource === 'user-config'
        ? ' (user config)'
        : ''

  const sizes = `${formatBytes(budget.bytes)} of ${formatBytes(budget.limit)} bytes${source}`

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

export function hostBudgetDiagnosticSteps(
  diagnostics: readonly GuidanceDiagnostic[],
): OutputPart[][] {
  const byPath = Map.groupBy(diagnostics, ({ path }) => path)

  return [...byPath].map(([path, entries]) => [
    'Atlas checked ',
    mark('path', visiblePath(path)),
    '. ',
    entries.map(({ message }) => message).join(' '),
  ])
}

export function hostBudgetSteps(
  context: ProjectContext,
  budget: HostBudget,
): OutputPart[][] {
  const steps = hostBudgetDiagnosticSteps(budget.diagnostics)

  if (budget.inheritedOverage.length > 0)
    steps.push([
      'The chain exceeds the limit because it includes ',
      ...formatPathList(budget.inheritedOverage),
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
    else
      step.push(
        'Run ',
        ...pickerStep(context, path),
        ' to disable this section.',
      )

    steps.push(step)
  }

  if (budget.over && budget.largestSections.length === 0) {
    const folder = scopeFolder(context, budget.path)
    const directories = [rulesLabel(context.scope, folder) + '/']

    if (folder !== undefined && budget.host === 'codex')
      directories.unshift(rulesLabel(context.scope) + '/')

    steps.push([
      'Shorten the authored rules in ',
      ...formatPathList(directories),
      '.',
    ])
  }

  return steps
}

function pickerStep(context: ProjectContext, path: string): OutputPart[] {
  const command = 'atlas rules -i'

  if (context.scope === 'project')
    return scopedStep(context, command, scopeFolder(context, path))

  const flags = scopeFlags(context)?.replace(
    /^ --scope user --home /,
    ' --scope user --home=',
  )

  return scopedCommandParts(command, flags)
}

function scopeFolder(
  context: ProjectContext,
  path: string,
): string | undefined {
  const folder = dirname(path)

  return context.scope === 'project' && folder !== '.' ? folder : undefined
}

function formatPathList(paths: readonly string[]): OutputPart[] {
  return pathList
    .formatToParts(paths)
    .map(({ type, value }) =>
      type === 'element' ? mark('path', visiblePath(value)) : value,
    )
}

function formatBytes(bytes: number): string {
  return bytes.toLocaleString('en-US')
}
