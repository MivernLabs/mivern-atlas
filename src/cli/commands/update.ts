import { renderLines } from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, updatePacks } from '../../project/index.ts'

export async function runUpdate(
  _invocation: Invocation,
  project: ProjectContext,
): Promise<void> {
  writeStdoutLine(renderLines(await updatePacks(project)))
}
