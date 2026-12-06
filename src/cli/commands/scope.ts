import { writeStatusLines } from '../status.ts'
import {
  mark,
  type OutputLine,
  type RunWithProgress,
} from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import {
  type ProjectContext,
  listScopes,
  removeScope,
} from '../../project/index.ts'

export async function runScope(
  { command, positionals, values }: Invocation,
  project: ProjectContext,
  _started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, action, path] = positionals

  if (action === 'list') {
    const rows = listScopes(project)

    if (values.json) {
      writeStdoutLine(JSON.stringify(rows, null, 2))

      return
    }

    writeStatusLines(
      rows.length === 0
        ? ['No per-path scopes configured.']
        : rows.flatMap(({ path, packs, rules }): OutputLine[] => [
            [mark('path', path)],
            [
              '  Packs: ',
              ...(packs.length
                ? packs.flatMap(({ name, version }, index) => {
                    const pin = mark('pack', `${name}@${version}`)

                    return index ? [', ', pin] : [pin]
                  })
                : ['none']),
            ],
            [
              '  Rules: ',
              ...(rules.length
                ? rules.flatMap((file, index) => {
                    const rule = mark('path', file)

                    return index ? [', ', rule] : [rule]
                  })
                : ['none']),
            ],
          ]),
    )

    return
  }

  if (action !== 'remove' || path === undefined)
    return usageError('Expected scope list or scope remove.', command)

  const lines = await progress((onProgress) =>
    removeScope({ ...project, onProgress }, path),
  )

  writeStatusLines(lines)
}
