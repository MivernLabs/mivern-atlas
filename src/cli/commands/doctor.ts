import { type Invocation } from '../arguments.ts'
import { type ProjectContext, doctorProject } from '../../project/index.ts'

export async function runDoctor(
  { values }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const diagnostics = await doctorProject(project)

  if (values.json) console.log(JSON.stringify(diagnostics, null, 2))
  else
    for (const item of diagnostics)
      console.log(`${item.level.toUpperCase()} ${item.file}: ${item.message}`)

  process.exitCode = diagnostics.some((item) => !item.ok) ? 1 : 0
}
