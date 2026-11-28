import { isAbsolute } from 'node:path'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { isHostId } from '../../hosts/index.ts'
import { installSkill } from '../../skills/index.ts'

export async function runSkill({
  command,
  values,
  positionals,
  scope,
}: Invocation): Promise<void> {
  const [, pack, alias] = positionals

  if (pack !== 'add' || alias === undefined)
    return usageError('Expected skill add.', command)

  // A local directory or GitHub URL already names one skill folder, so
  // --name has nothing to select.
  const folderSource =
    alias.startsWith('.') || isAbsolute(alias) || alias.startsWith('https://')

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

  console.log(
    await installSkill(process.cwd(), alias, {
      scope,
      hosts,
      dryRun: values['dry-run'],
      name: values.name,
      ref: values.ref,
      path: values.path,
      home: values.home,
    }),
  )
}
