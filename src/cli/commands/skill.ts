import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { parseHosts } from '../host-options.ts'
import { type OutputLine, type RunWithProgress } from '../../output/index.ts'
import { type ProjectContext, scopeFlags } from '../../project/index.ts'
import {
  installSkillLines,
  removeSkill,
  isLocalRequest,
} from '../../skills/index.ts'

export async function runSkill(
  { command, values, positionals, scope }: Invocation,
  project: ProjectContext,
  _started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, pack, alias] = positionals

  if ((pack !== 'add' && pack !== 'remove') || alias === undefined) {
    return usageError('Expected skill add or skill remove.', command)
  }

  // A local directory or GitHub URL already names one skill folder, so
  // --name has nothing to select.
  const folderSource = isLocalRequest(alias) || alias.startsWith('https://')

  if (values.name !== undefined && folderSource) {
    return usageError(
      '--name selects a skill from a pack. For a local directory, pass the skill folder as the source. For a GitHub URL, pass the skill folder with --path.',
      command,
    )
  }

  const selection = parseHosts(values.host, command)

  if (!selection) return

  const { hosts } = selection

  if (pack === 'remove') {
    const recovered: OutputLine[] = []

    const lines = await removeSkill(process.cwd(), alias, {
      scope,
      flags: scopeFlags(project),
      // --host all removes every copy, as no --host does.
      hosts: hosts === 'all' ? undefined : hosts,
      dryRun: values['dry-run'],
      home: values.home,
      onRecovery: (line) => {
        recovered.push(line)
      },
    }).catch((error: unknown) => {
      writeStatusLines(recovered)

      throw error
    })

    writeStatusLines(lines)

    return
  }

  const lines = await progress((onProgress) =>
    installSkillLines(process.cwd(), alias, {
      scope,
      flags: scopeFlags(project),
      hosts,
      dryRun: values['dry-run'],
      name: values.name,
      ref: values.ref,
      path: values.path,
      home: values.home,
      onProgress,
    }),
  )

  writeStatusLines(lines)
}
