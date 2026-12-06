import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { isAbsolute } from 'node:path'
import {
  type CommandResult,
  executable,
  executablePath,
  runExecutable,
  toolEnvironment,
} from '../process/index.ts'

export { toolEnvironment, type CommandResult } from '../process/index.ts'

// How Atlas runs git: the PATH it resolves git from and how long it waits.
// Tests pass their own.
export type GitSearch = { path?: string; timeout?: number }

// Options that keep a read-only git command from running a configured
// program or trusting cached folder state. core.fsmonitor names a program
// that git would start, and the untracked cache can skip changed folders.
// Neither changes which files git reports.
const readOnly = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.untrackedCache=false',
]

type GitOptions = {
  root: string
  cwd: string
  args: string[]
  search?: GitSearch
}

// Returns Git's output, or undefined when Git is missing, fails or times out.
export function runGit(options: GitOptions): Buffer | undefined {
  const result = readGit(options)

  if (!result || result.error || result.status !== 0) return undefined

  return result.stdout
}

// Resolve Git from PATH and refuse an executable inside root. Giving the
// child an explicit environment also captures its error output for callers
// that need to distinguish a specific Git diagnosis from other failures.
export function readGit(
  options: GitOptions,
  env?: NodeJS.ProcessEnv,
): SpawnSyncReturns<Buffer> | undefined {
  const { root, cwd, args, search = {} } = options
  const { path = process.env.PATH ?? '', timeout = 10_000 } = search
  const resolved = executable('git', root, path, root)

  if (!resolved) return undefined

  return spawnSync(resolved, [...readOnly, ...args], {
    cwd,
    env,
    shell: false,
    stdio: ['ignore', 'pipe', env === undefined ? 'ignore' : 'pipe'],
    // Node's default 1 MiB holds about 30,000 AGENTS.md paths. A larger
    // list fails and the caller falls back.
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    killSignal: 'SIGKILL',
    windowsHide: true,
  })
}

export async function runTool(options: {
  name: 'git' | 'gh'
  projectRoot?: string
  cwd: string
  args: string[]
  env: NodeJS.ProcessEnv
  signal: AbortSignal
  maxBuffer: number
}): Promise<CommandResult> {
  const { name, cwd, args, env, signal, maxBuffer, projectRoot } = options

  const environment = toolEnvironment(env)
  environment.PATH = executablePath(cwd, environment.PATH ?? '')
  const command = executable(name, cwd, environment.PATH, projectRoot)

  if (signal.aborted) return { kind: 'timeout' }
  if (!command || !isAbsolute(command)) return { kind: 'missing' }

  return runExecutable({
    command,
    cwd,
    args: name === 'git' ? [...readOnly, ...args] : args,
    env: environment,
    signal,
    maxBuffer,
  })
}
