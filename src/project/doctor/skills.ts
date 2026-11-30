import { type ProjectContext, destination, scopeFlags } from '../context.ts'
import { errorMessage } from '../../errors/index.ts'
import { type RegisteredHost } from '../../hosts/index.ts'
import { atomicNoReplaceAvailable, stat } from '../../files/index.ts'
import { skillDiagnostics } from '../../skills/index.ts'
import { type Diagnostic, diagnostic } from './diagnostic.ts'

export function checkSkills(
  context: ProjectContext,
  selected: RegisteredHost['id'][],
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  try {
    const state = stat(
      context.scope === 'user'
        ? destination(context, context.directory)
        : context.directory,
    )

    if (!state || state.isDirectory()) {
      diagnostics.push(
        ...skillDiagnostics(
          context.root,
          { scope: context.scope, flags: scopeFlags(context) },
          selected,
          context.homeOverride,
        ),
      )
    }
  } catch (error) {
    diagnostics.push(diagnostic('fail', 'skills', errorMessage(error)))
  }

  if (!atomicNoReplaceAvailable()) {
    diagnostics.push(
      diagnostic(
        'warn',
        'skills',
        'This system has no atomic no-replace rename. Atlas checks each skill destination before it publishes, and a folder created after that check is replaced only when it is empty.',
      ),
    )
  }

  return diagnostics
}
