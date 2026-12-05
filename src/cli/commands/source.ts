import { AtlasError } from '../../errors/index.ts'
import { isSplitSource } from '../../manifest/index.ts'
import {
  mark,
  type OutputLine,
  type RunWithProgress,
} from '../../output/index.ts'
import {
  type ProjectContext,
  addSource,
  listSources,
  removeSource,
  updateSource,
} from '../../project/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'
import { usageError } from '../usage.ts'

export async function runSource(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
  _started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, action, alias, target] = positionals

  if (action === 'list') {
    const rows = listSources(project).map(([alias, source]) => {
      if (typeof source === 'string')
        return { alias, kind: 'local' as const, path: source }
      if (isSplitSource(source))
        return { alias, kind: 'split' as const, ...source }

      return { alias, kind: 'github' as const, ...source }
    })

    if (values.json) {
      writeStdoutLine(JSON.stringify(rows, null, 2))

      return
    }

    writeStatusLines(
      rows.length === 0
        ? ['No sources configured.']
        : rows.flatMap((row): OutputLine[] => {
            const name: OutputLine = [mark('pack', row.alias), `  ${row.kind}`]

            if (row.kind === 'local')
              return [name, ['  ', mark('path', row.path)]]
            if (row.kind === 'split')
              return [
                name,
                [
                  '  Guidance ',
                  mark('path', row.guidance),
                  '  Skills ',
                  mark('path', row.skills),
                ],
              ]

            return [
              name,
              [
                '  ',
                mark(
                  'path',
                  row.path === undefined ? row.repo : `${row.repo}/${row.path}`,
                ),
                ` @ ${row.ref}`,
              ],
            ]
          }),
    )

    return
  }

  if (action === 'remove' && alias !== undefined) {
    writeStatusLines(await removeSource(project, alias))

    return
  }

  if (action === 'update' && alias !== undefined) {
    try {
      const lines = await progress((onProgress) =>
        updateSource({ ...project, onProgress }, alias, {
          ref: values.ref,
          dryRun: values['dry-run'],
        }),
      )

      writeStatusLines(lines)
    } catch (error) {
      if (
        error instanceof AtlasError &&
        error.code === 'source-update-local-ref'
      )
        return usageError(error.what, command)

      throw error
    }

    return
  }

  if (action !== 'add' || alias === undefined || target === undefined)
    return usageError('Expected source add, list, update or remove.', command)

  const lines = await progress((onProgress) =>
    addSource(
      { ...project, onProgress },
      alias,
      target,
      values.ref,
      values.path,
    ),
  )

  writeStatusLines(lines)
}
