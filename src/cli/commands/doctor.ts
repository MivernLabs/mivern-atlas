import { renderLine } from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import {
  type ProjectContext,
  doctorProject,
  diagnosticLine,
} from '../../project/index.ts'

export async function runDoctor(
  { values }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const diagnostics = await doctorProject(project)

  if (values.json) {
    const json = diagnostics.map((item) => ({
      ...item,
      message: renderLine(item.message),
    }))

    writeStdoutLine(JSON.stringify(json, null, 2))
  } else {
    for (const item of diagnostics)
      writeStdoutLine(renderLine(diagnosticLine(item)))
  }

  process.exitCode = diagnostics.some((item) => !item.ok) ? 1 : 0
}
