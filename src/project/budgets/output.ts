import { dirname } from 'node:path'
import { visiblePath } from '../../guidance/index.ts'
import {
  mark,
  scopedCommandParts,
  type OutputPart,
} from '../../output/index.ts'
import { pathFlag, scopeFlags, type ProjectContext } from '../context.ts'
import { type GuidanceDiagnostic } from '../guidance-read.ts'
import { type GuidanceFileSize } from './chain.ts'
import { type HostBudget, type HostBudgetReport } from './measure.ts'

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
      ? [' Atlas measured ', ...formatFileList(budget.files), '.']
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
  budget: HostBudgetReport,
): OutputPart[][] {
  const steps = hostBudgetDiagnosticSteps(budget.diagnostics)
  const { rulesRecovery } = budget

  if (rulesRecovery?.kind === 'other-content') {
    const step: OutputPart[] =
      budget.host === 'codex'
        ? [
            "Content outside this project's Atlas sections reaches the Codex limit in ",
            ...formatFileList(rulesRecovery.files),
            '.',
          ]
        : [
            "The file's content outside the Atlas section reaches the Antigravity limit.",
          ]

    return [...steps, step]
  }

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

  if (
    rulesRecovery?.kind === 'rules-folders' &&
    budget.largestSections.length === 0
  )
    steps.push([
      'Shorten the authored rules in ',
      ...formatPathList(rulesRecovery.paths),
      '.',
    ])

  return steps
}

function pickerStep(context: ProjectContext, path: string): OutputPart[] {
  const command = 'atlas rules -i'
  const folder = dirname(path)

  if (context.scope === 'project' && folder !== '.') {
    const flags = pathFlag(folder)?.replace(/^ --path /, ' --path=')

    if (flags === undefined)
      return [mark('command', command), ' with the same scope options']

    return scopedCommandParts(command, flags)
  }

  const flags = scopeFlags(context)?.replace(
    /^ --scope user --home /,
    ' --scope user --home=',
  )

  return scopedCommandParts(command, flags)
}

function formatFileList(files: readonly GuidanceFileSize[]): OutputPart[] {
  const sizesByPath = new Map(files.map(({ path, bytes }) => [path, bytes]))

  return formatPathList([...sizesByPath.keys()], sizesByPath)
}

function formatPathList(
  paths: readonly string[],
  sizes?: ReadonlyMap<string, number>,
): OutputPart[] {
  return pathList.formatToParts(paths).flatMap(({ type, value }) => {
    if (type !== 'element') return [value]

    const path = mark('path', visiblePath(value))
    const bytes = sizes?.get(value)

    return bytes === undefined
      ? [path]
      : [path, ` (${formatBytes(bytes)} bytes)`]
  })
}

function formatBytes(bytes: number): string {
  return bytes.toLocaleString('en-US')
}
