import { type ProjectContext, destination, scopeFlags } from '../context.ts'
import { errorMessage } from '../../errors/index.ts'
import { checkGithubInterrupt } from '../../github/index.ts'
import { type RegisteredHost } from '../../hosts/index.ts'
import { atomicNoReplaceAvailable, stat } from '../../files/index.ts'
import { type SkillSyncPlan, skillDiagnostics } from '../../skills/index.ts'
import { type Diagnostic, diagnostic } from '../../output/index.ts'

export async function checkSkills(
  context: ProjectContext,
  selected: RegisteredHost['id'][],
  syncPlan: SkillSyncPlan,
): Promise<Diagnostic[]> {
  checkGithubInterrupt()

  const diagnostics: Diagnostic[] = []

  try {
    const state = stat(
      context.scope === 'user'
        ? destination(context, context.directory)
        : context.directory,
    )

    if (!state || state.isDirectory()) {
      diagnostics.push(
        ...(await skillDiagnostics(
          context.root,
          { scope: context.scope, flags: scopeFlags(context) },
          selected,
          context.homeOverride,
          context.cwd,
          syncPlan,
        )),
      )
    }
  } catch (error) {
    checkGithubInterrupt()
    diagnostics.push(diagnostic('fail', 'skills', errorMessage(error)))
  }

  checkGithubInterrupt()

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
