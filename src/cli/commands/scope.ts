import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import {
  type ProjectContext,
  listScopes,
  removeScope,
} from '../../project/index.ts'

export async function runScope(
  { positionals }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const [, pack, alias] = positionals

  const lines =
    pack === 'list' ? listScopes(project) : await removeScope(project, alias!)

  writeStatusLines(lines)
}
