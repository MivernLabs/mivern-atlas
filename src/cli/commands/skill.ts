import { writeStdoutLine } from '../../terminal/index.ts'
import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { AtlasError, suggest } from '../../errors/index.ts'
import {
  mark,
  type OutputLine,
  type RunWithProgress,
} from '../../output/index.ts'
import {
  type ProjectContext,
  requirePackManifest,
  scopeFlags,
} from '../../project/index.ts'
import { allHosts, isHostId } from '../../hosts/index.ts'
import {
  installSkillLines,
  listSkills,
  updateSkills,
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

  if (pack === 'list') {
    if (scope === 'project') requirePackManifest(project)

    const rows = listSkills(project.cwd, scope, values.home)

    if (values.json) {
      writeStdoutLine(JSON.stringify(rows, null, 2))

      return
    }

    writeStatusLines(
      rows.length === 0
        ? ['No skills selected.']
        : rows.flatMap(({ name, source, revision, hosts }): OutputLine[] => [
            [mark('skill', name), revision === null ? '' : `  ${revision}`],
            ['  ', mark('path', source)],
            [
              `  Hosts  ${hosts === null ? 'detected at install time' : hosts.join(', ') || 'none'}`,
            ],
          ]),
    )

    return
  }

  if (pack === 'update') {
    try {
      await progress((onProgress) =>
        updateSkills(
          project.cwd,
          {
            scope,
            flags: scopeFlags(project),
            names: positionals.slice(2),
            dryRun: values['dry-run'],
            ref: values.ref,
            home: values.home,
            onProgress,
          },
          writeStatusLines,
        ),
      )
    } catch (error) {
      if (
        error instanceof AtlasError &&
        error.code === 'skill-update-ref-unused'
      )
        return usageError(error.what, command)

      throw error
    }

    return
  }

  if ((pack !== 'add' && pack !== 'remove') || alias === undefined)
    return usageError('Expected skill add, list, update or remove.', command)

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

  const invalidHost = requested.find(
    (host) => host !== 'all' && !isHostId(host),
  )

  if (invalidHost !== undefined) {
    return usageError(`Unknown host "${invalidHost}".`, command, {
      suggestions: suggest(invalidHost, [...allHosts, 'all']),
      next: [
        ['Run ', mark('command', 'atlas hosts'), ' for supported host IDs.'],
      ],
    })
  }

  const hosts = requested.includes('all')
    ? 'all'
    : values.host?.filter(isHostId)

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
