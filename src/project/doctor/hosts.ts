import { mark } from '../../output/index.ts'
import { type ProjectContext, label } from '../context.ts'
import { errorMessage } from '../../errors/index.ts'
import { type RegisteredHost } from '../../hosts/index.ts'
import {
  projectHostWarnings,
  codexPath,
  hostDestination,
  overrideBoundary,
} from '../host-targets.ts'
import { codexConfig } from '../../guidance/index.ts'
import { readBytes } from '../../files/index.ts'
import { type Diagnostic, diagnostic } from './diagnostic.ts'

export function checkUserHosts(
  context: ProjectContext,
  hosts: RegisteredHost[],
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  if (hosts.length === 0)
    diagnostics.push(
      diagnostic('warn', label(context, context.manifest), [
        'No user guidance hosts selected. Run ',
        mark('command', 'atlas hosts --scope user'),
        ' to inspect detection or set hosts in the manifest.',
      ]),
    )

  for (const host of hosts) {
    if (!host.userInstruction)
      diagnostics.push(
        diagnostic(
          'warn',
          host.id,
          `${host.name} is unsupported for user guidance. ${host.notes}`,
        ),
      )
  }

  diagnostics.push(
    ...projectHostWarnings(context, hosts).map((message) =>
      diagnostic('warn', 'hosts', message),
    ),
  )

  const path = codexPath(context, hosts)

  if (path !== undefined) {
    const file = label(context, path)

    try {
      const config = codexConfig(
        readBytes(
          hostDestination(context, path, overrideBoundary(context, 'codex')),
        ),
        file,
      )

      if (config.invalid)
        diagnostics.push(
          diagnostic(
            'warn',
            file,
            'project_doc_max_bytes must be a nonnegative integer.',
          ),
        )
      else if (config.bytes === undefined)
        diagnostics.push(
          diagnostic('warn', file, [
            'Run ',
            mark('command', 'atlas sync --scope user'),
            ' to set project_doc_max_bytes = 65536.',
          ]),
        )
      else if (config.bytes < 65536)
        diagnostics.push(
          diagnostic(
            'warn',
            file,
            `project_doc_max_bytes is ${config.bytes}. Increase it to at least 65536 to allow more guidance.`,
          ),
        )
      else
        diagnostics.push(
          diagnostic(
            'ok',
            file,
            'project_doc_max_bytes allows at least 65536 bytes.',
          ),
        )
    } catch (error) {
      diagnostics.push(diagnostic('fail', file, errorMessage(error)))
    }
  }

  return diagnostics
}
