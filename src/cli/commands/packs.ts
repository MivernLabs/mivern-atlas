import { mark, toned, type RunWithProgress } from '../../output/index.ts'
import { listPacks, type ProjectContext } from '../../project/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'

export async function runPacks(
  { values }: Invocation,
  project: ProjectContext,
  _started: number,
  progress: RunWithProgress,
): Promise<void> {
  const offline = values.offline === true

  const { packs, hasGithubSource, warnings } = await progress((onProgress) =>
    listPacks({ ...project, onProgress }, { folder: values.path, offline }),
  )

  writeStatusLines(warnings)

  if (offline && hasGithubSource)
    writeStatusLines([
      toned(
        'warning',
        'Atlas is offline, so GitHub sources list only verified cached pins.',
      ),
    ])

  if (values.json) writeStdoutLine(JSON.stringify(packs, null, 2))
  else
    writeStatusLines(
      packs.map(({ name, version, description, selected }) => [
        mark('pack', name),
        ` (${version}, ${selected ? 'selected' : 'not selected'})`,
        ...(description === null ? [] : ['\n  ', mark('hint', description)]),
      ]),
    )
}
