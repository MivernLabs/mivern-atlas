import { writeStatusLines } from '../status.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import {
  type ProjectContext,
  listScopes,
  removeScope,
} from '../../project/index.ts'

export async function runScope(
  { positionals }: Invocation,
  project: ProjectContext,
  _started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, pack, alias] = positionals

  const lines =
    pack === 'list'
      ? listScopes(project)
      : await progress((onProgress) =>
          removeScope({ ...project, onProgress }, alias!),
        )

  writeStatusLines(lines)
}
