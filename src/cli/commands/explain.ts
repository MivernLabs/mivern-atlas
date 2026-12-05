import { explain, type ExplainResult } from '../../explain/index.ts'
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
    ...(path === undefined ? {} : { path }),
    ...(values.home === undefined ? {} : { home: values.home }),
    ...(selection.hosts === undefined ? {} : { hosts: selection.hosts }),
  })

  if (values.json) writeStdoutLine(JSON.stringify(result, null, 2))
  else writeStatusLines(explanationLines(result))
}

function explanationLines(result: ExplainResult): OutputLine[] {
  const scope = result.scope === 'user' ? 'Personal profile' : 'Project'
  const folder = result.folder ? ` (scope ${escapeHidden(result.folder)})` : ''

  const lines: OutputLine[] = [
    [
      mark('major', scope),
      ' ',
      mark('path', escapeHidden(result.root)),
      folder,
    ],
    ['Path ', mark('path', escapeHidden(result.path))],
    '',
    [mark('major', 'Configured guidance')],
  ]

  for (const group of result.groups) {
    const title =
      group.folder ?? (result.scope === 'user' ? 'Personal' : 'Root')

    lines.push(['  ', mark('minor', escapeHidden(title))])

    for (const rule of group.rules) {
      lines.push(['    Rule ', mark('path', escapeHidden(rule))])
    }

    for (const pack of group.packs) {
      const { source } = pack

      const origin =
        source.kind === 'bundled'
          ? 'bundled'
          : source.kind === 'local'
            ? `local source ${source.alias} at ${source.path}`
            : `GitHub source ${source.alias} at ${source.repository}${source.path ? '/' + source.path : ''}@${source.commit}`

      lines.push([
        '    Pack ',
        mark('pack', `${pack.name}@${pack.version}`),
        ` (${escapeHidden(origin)})`,
      ])

      for (const { heading, occurrence, enabled } of pack.sections) {
        const ordinal = occurrence === undefined ? '' : ` (${occurrence})`

        lines.push([
          '      ',
          mark('hint', enabled ? 'Enabled' : 'Disabled'),
          ` ${escapeHidden(heading)}${ordinal}`,
        ])
      }
    }

    if (!group.rules.length && !group.packs.length)
      lines.push('    No rules or packs.')
  }

  for (const host of result.hosts) {
    lines.push('', [mark('major', host.id)])

    for (const file of host.files) {
      const discovery =
        file.discovery === 'automatic'
          ? ''
          : file.discovery === 'manual'
            ? ', manual read'
            : ', requires host configuration'

      const group = file.group === null ? undefined : result.groups[file.group]

      const applies = group
        ? `, ${escapeHidden(group.folder ?? (result.scope === 'user' ? 'personal' : 'root'))} guidance`
        : ''

      lines.push([
        '  File ',
        mark('path', escapeHidden(file.path)),
        ` (${file.bytes} bytes${applies}${discovery})`,
      ])
    }

    if (!host.files.length) lines.push('  No guidance files.')

    for (const budget of host.budgets) {
      lines.push([
        '  Budget ',
        `${budget.bytes} / ${budget.limit} bytes`,
        ...(budget.over ? [mark('verb', ' over limit')] : []),
        ` (${budget.files.map(escapeHidden).join(' + ') || 'no files'})`,
      ])
    }

    for (const { name, path, source, revision } of host.skills) {
      lines.push([
        '  Skill ',
        mark('skill', name),
        ' at ',
        mark('path', escapeHidden(path)),
        ` (${escapeHidden(source)}${revision ? '@' + escapeHidden(revision) : ''})`,
      ])
    }

    if (!host.skills.length) lines.push('  No installed Atlas skills.')
  }

  if (!result.hosts.length) lines.push('', 'No hosts selected.')

  return lines
}
