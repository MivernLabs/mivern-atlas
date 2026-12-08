import { errorMessage, isProgrammingError } from '../../errors/index.ts'
import { type Manifest } from '../../manifest/index.ts'
import { type Diagnostic, diagnostic } from '../../output/index.ts'
import { type ProjectContext, label, scopedStep } from '../context.ts'
import { prepareMcp, reportMcp } from '../mcp.ts'
import { mcpInstallsFile } from '../../files/index.ts'

export function checkMcp(
  context: ProjectContext,
  manifest: Manifest,
  groupDefaultHosts: boolean,
): Diagnostic[] {
  try {
    const { entries } = prepareMcp(context, manifest)
    const { summary, skipped } = reportMcp(context, entries)

    const rows = groupDefaultHosts
      ? summary.filter(({ status }) => status !== 'skipped')
      : summary

    const diagnostics = rows.map(({ file, name, host, status, message }) => {
      const drift = [
        'add',
        'replace',
        'remove',
        'record',
        'forget',
        'release',
      ].includes(status)

      let level: Diagnostic['level'] = 'fail'

      if (status === 'current' || status === 'unowned') level = 'ok'
      if (status === 'shared' || status === 'skipped') level = 'info'

      return diagnostic(
        level,
        file ?? 'MCP',
        `MCP ${name} (${host}). ${message}`,
        drift ? ['Run ', ...scopedStep(context, 'atlas sync'), '.'] : undefined,
      )
    })

    for (const { name, host, warnings = [] } of summary) {
      for (const { file, message } of warnings)
        diagnostics.push(
          diagnostic('warn', file, `MCP ${name} (${host}). ${message}`),
        )
    }

    if (groupDefaultHosts) {
      for (const { name, message } of skipped)
        diagnostics.push(diagnostic('info', 'MCP', [name, '  ', message]))
    }

    return diagnostics
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return [
      diagnostic(
        'fail',
        label(context, context.directory) + '/' + mcpInstallsFile,
        errorMessage(error),
      ),
    ]
  }
}
