import { isMcpCommand, isMcpEnvName, isMcpName } from '../../manifest/index.ts'
import { escapeHidden } from '../../guidance/index.ts'
import {
  mark,
  toned,
  type OutputLine,
  type RunWithProgress,
} from '../../output/index.ts'
import {
  editMcp,
  listMcp,
  mcpAddHosts,
  type ProjectContext,
} from '../../project/index.ts'
import { visibleTerminalText, writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { parseHosts } from '../host-options.ts'
import { writeReportFailure } from '../operation-report.ts'
import { writeStatusLines } from '../status.ts'
import { usageError } from '../usage.ts'

export async function runMcp(
  { command, positionals, values, mcpCommand }: Invocation,
  project: ProjectContext,
  _started: number,
  _progress: RunWithProgress,
  signal: AbortSignal,
): Promise<void> {
  const [, action, name] = positionals

  if (action === 'serve') {
    const { serveAtlasStdio } = await import('../../mcp/index.ts')
    await serveAtlasStdio({ cwd: project.cwd, home: values.home, signal })

    return
  }

  if (action === 'list') {
    const rows = listMcp(project)

    if (values.json) writeStdoutLine(JSON.stringify(rows, null, 2))
    else
      writeStatusLines(
        rows.length === 0
          ? ['No MCP servers selected.']
          : rows.flatMap(
              ({
                name,
                command,
                args,
                env,
                hosts,
                warnings = [],
              }): OutputLine[] => [
                [mark('verb', name)],
                [
                  '  Command  ',
                  mark(
                    'command',
                    [command, ...args]
                      .map((arg) =>
                        visibleTerminalText(escapeHidden(JSON.stringify(arg))),
                      )
                      .join(' '),
                  ),
                ],
                ['  Hosts    ', hosts.join(', ') || 'none'],
                ...(env.length > 0 ? [['  Env      ', env.join(', ')]] : []),
                ...warnings.map(({ host, message }) =>
                  // The warning mark takes the place of the row indent.
                  toned('warning', [
                    'Warning  ',
                    `${host}: `,
                    visibleTerminalText(escapeHidden(message)),
                  ]),
                ),
              ],
            ),
      )

    return
  }

  if (name === undefined || !isMcpName(name))
    return usageError(
      'Start the MCP server name with a letter or digit. Use letters, digits, hyphens or underscores for the rest.',
      command,
    )

  const dryRun = values['dry-run'] ?? false

  if (action === 'remove') {
    const report = await editMcp(
      project,
      name,
      { kind: 'remove' },
      dryRun,
      signal,
    )

    writeStatusLines(report.lines)
    writeReportFailure(report)

    return
  }

  const [serverCommand, ...args] = mcpCommand

  if (
    serverCommand === undefined ||
    !isMcpCommand(serverCommand) ||
    args.some((arg) => arg.includes('\0'))
  )
    return usageError(
      'Pass a nonempty stdio command and arguments without NUL characters.',
      command,
    )

  const env = values.env

  if (env?.some((name) => !isMcpEnvName(name)))
    return usageError(
      'Pass environment variable names with --env. Use letters, digits and underscores, and start each name with a letter or underscore.',
      command,
    )

  const requested = parseHosts(values.host, command)

  if (!requested) return

  const targets =
    requested.hosts === undefined
      ? undefined
      : mcpAddHosts(project, requested.named, requested.hosts === 'all')

  if (targets && 'unsupported' in targets)
    return usageError(targets.unsupported, command)

  const selection = {
    command: serverCommand,
    ...(args.length > 0 && { args }),
    ...(env !== undefined && { env: [...new Set(env)] }),
    ...(targets && { hosts: targets.hosts }),
  }

  const report = await editMcp(
    project,
    name,
    { kind: 'add', selection },
    dryRun,
    signal,
  )

  writeStatusLines(report.lines)
  writeReportFailure(report)
}
