import { writeProjectReport } from '../brand.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, removePack } from '../../project/index.ts'

export async function runRemove(
  { values, positionals }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const [, pack] = positionals
  const started = performance.now()

  writeProjectReport(await removePack(project, pack!, values.path), started)
}
