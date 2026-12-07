import {
  explain,
  type ExplainedFile,
  type ExplainedSource,
  type ExplainResult,
} from '../../explain/index.ts'
import { AtlasError } from '../../errors/index.ts'
import { escapeHidden } from '../../guidance/index.ts'
import { mark, type OutputLine } from '../../output/index.ts'
import { type ProjectContext } from '../../project/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { parseHosts } from '../host-options.ts'
import { writeStatusLines } from '../status.ts'

export async function runExplain(
  { command, positionals, scope, values }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const selection = parseHosts(values.host, command)

  if (!selection) return

  const path = positionals[1]

  const result = await explain({
    cwd: project.cwd,
    scope,
    path,
    home: values.home,
    hosts: selection.hosts,
  }).catch((error: unknown) => {
    if (error instanceof AtlasError && error.code === 'explain-path') {
      throw new AtlasError(error.code, terminalText(error.what))
    }

    throw error
  })

  if (values.json) writeStdoutLine(JSON.stringify(result, null, 2))
  else writeStatusLines(explanationLines(result))
}

function explanationLines(result: ExplainResult): OutputLine[] {
  const scope = result.scope === 'user' ? 'Personal profile' : 'Project'
  const folder = result.folder ? ` (scope ${terminalText(result.folder)})` : ''

  const lines: OutputLine[] = [
    [
      mark('major', scope),
      ' ',
      mark('path', terminalText(result.root)),
      folder,
    ],
    ['Path ', mark('path', terminalText(result.path))],
    '',
    [mark('major', 'Configured guidance')],
  ]

  for (const group of result.groups) {
    const title =
      group.folder ?? (result.scope === 'user' ? 'Personal' : 'Root')

    lines.push(['  ', mark('minor', terminalText(title))])

    for (const rule of group.rules) {
      lines.push(['    Rule ', mark('path', terminalText(rule))])
    }

    for (const pack of group.packs) {
      const origin = sourceLabel(pack.source)

      lines.push([
        '    Pack ',
        mark('pack', `${pack.name}@${pack.version}`),
        ` (${terminalText(origin)})`,
      ])

      for (const { heading, occurrence, enabled } of pack.sections) {
        const ordinal = occurrence === undefined ? '' : ` (${occurrence})`

        lines.push([
          '      ',
          mark('hint', enabled ? 'Enabled' : 'Disabled'),
          ` ${terminalText(heading)}${ordinal}`,
        ])
      }
    }

    if (!group.rules.length && !group.packs.length) {
      lines.push('    No rules or packs.')
    }
  }

  for (const host of result.hosts) {
    lines.push('', [mark('major', host.id)])

    for (const file of host.files) {
      const discovery = discoveryLabel(file.discovery)
      const group = file.group === null ? undefined : result.groups[file.group]

      const defaultGroupLabel = result.scope === 'user' ? 'personal' : 'root'

      const applies = group
        ? `, ${terminalText(group.folder ?? defaultGroupLabel)} guidance`
        : ''

      lines.push([
        '  File ',
        mark('path', terminalText(file.path)),
        ` (${file.bytes} bytes${applies}${discovery})`,
      ])
    }

    const inherited = host.inheritedGuidance

    if (!host.files.length && !inherited?.files.length) {
      lines.push('  No guidance files.')
    }

    if (result.scope === 'project' && inherited === null) {
      lines.push('  Atlas does not know where this host loads parent guidance.')
    }

    if (inherited?.files.length) {
      lines.push([
        '  Inherited guidance ',
        mark('minor', `(${inherited.bytes} bytes)`),
      ])

      for (const { path, bytes } of inherited.files) {
        lines.push([
          '    ',
          mark('path', terminalText(path)),
          ` (${bytes} bytes)`,
        ])
      }
    }

    for (const { path, message } of host.diagnostics) {
      lines.push([
        '  ',
        mark('path', terminalText(path)),
        ' ',
        terminalText(message),
      ])
    }

    for (const budget of host.budgets) {
      lines.push([
        '  Budget ',
        `${budget.bytes} / ${budget.limit} bytes`,
        ...(host.id === 'codex' ? [' (default)'] : []),
        ...(budget.over ? [mark('verb', ' over limit')] : []),
        ` (${budget.files.map(terminalText).join(' + ') || 'no files'})`,
      ])
    }

    for (const { name, path, source, revision } of host.skills) {
      lines.push([
        '  Skill ',
        mark('skill', name),
        ' at ',
        mark('path', terminalText(path)),
        ` (${terminalText(source)}${revision ? '@' + terminalText(revision) : ''})`,
      ])
    }

    if (!host.skills.length) lines.push('  No installed Atlas skills.')
  }

  if (!result.hosts.length) lines.push('', 'No hosts selected.')

  return lines
}

function sourceLabel(source: ExplainedSource): string {
  switch (source.kind) {
    case 'bundled':
      return 'bundled'
    case 'local':
      return `local source ${source.alias} at ${source.path}`

    case 'github': {
      const directory = source.path ? '/' + source.path : ''

      return `GitHub source ${source.alias} at ${source.repository}${directory}@${source.commit}`
    }
  }
}

function discoveryLabel(discovery: ExplainedFile['discovery']): string {
  switch (discovery) {
    case 'automatic':
      return ''
    case 'manual':
      return ', manual read'
    case 'configuration':
      return ', requires host configuration'
  }
}

function terminalText(text: string): string {
  return escapeHidden(text).replace(
    /[\x00-\x1f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}
