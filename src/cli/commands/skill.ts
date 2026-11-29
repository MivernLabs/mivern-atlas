import { renderLines } from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { isHostId } from '../../hosts/index.ts'
import {
  installSkillLines,
  removeSkill,
  isLocalRequest,
} from '../../skills/index.ts'

export async function runSkill({
  command,
  values,
  positionals,
  scope,
}: Invocation): Promise<void> {
  const [, pack, alias] = positionals

  if ((pack !== 'add' && pack !== 'remove') || alias === undefined)
    return usageError('Expected skill add or skill remove.', command)

  if (
    pack === 'remove' &&
    (values.name !== undefined ||
      values.ref !== undefined ||
      values.path !== undefined)
  ) {
    return usageError(
      'atlas skill remove takes the skill name and accepts --scope, --home, --host and --dry-run.',
      command,
    )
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

  const requested = values.host ?? []

  if (!requested.every((host) => host === 'all' || isHostId(host))) {
    return usageError(
      'Pass --host with a supported host ID or all. Run atlas hosts for the IDs.',
      command,
    )
  }

  const hosts = requested.includes('all')
    ? 'all'
    : values.host?.filter(isHostId)

  if (pack === 'remove') {
    const lines = await removeSkill(process.cwd(), alias, {
      scope,
      // --host all removes every copy, as no --host does.
      hosts: hosts === 'all' ? undefined : hosts,
      dryRun: values['dry-run'],
      home: values.home,
    })

    writeStdoutLine(renderLines(lines))

    return
  }

  const lines = await installSkillLines(process.cwd(), alias, {
    scope,
    hosts,
    dryRun: values['dry-run'],
    name: values.name,
    ref: values.ref,
    path: values.path,
    home: values.home,
  })

  writeStdoutLine(renderLines(lines))
}
