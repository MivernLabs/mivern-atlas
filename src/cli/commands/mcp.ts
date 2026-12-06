import { type RunWithProgress } from '../../output/index.ts'
import { type ProjectContext } from '../../project/index.ts'
import { type Invocation } from '../arguments.ts'

export async function runMcp(
  { positionals, values }: Invocation,
  project: ProjectContext,
  _started: number,
  _progress: RunWithProgress,
  signal: AbortSignal,
): Promise<void> {
  if (positionals[1] === 'serve') {
    const { serveAtlasStdio } = await import('../../mcp/index.ts')
    await serveAtlasStdio({ cwd: project.cwd, home: values.home, signal })
  }
}
