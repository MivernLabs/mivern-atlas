import { spawnSync } from 'node:child_process'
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

// Runs git in cwd and returns its output, or undefined when git is missing,
// fails or takes longer than the timeout. Atlas resolves git from PATH itself
// and refuses a git inside root, because Windows would otherwise run a
// git.exe found in that folder. The command runs without a shell for at most
// 10 seconds by default.
export function runGit(options: {
  root: string
  cwd: string
  args: string[]
  search?: GitSearch
}): Buffer | undefined {
  const { root, cwd, args, search = {} } = options
  const { path = process.env.PATH ?? '', timeout = 10_000 } = search
  const resolved = executable('git', root, path, root)

  if (!resolved) return undefined

  const result = spawnSync(resolved, [...readOnly, ...args], {
    cwd,
    shell: false,
    stdio: ['ignore', 'pipe', 'ignore'],
    // Node's default 1 MiB holds about 30,000 AGENTS.md paths. A larger
    // list fails and the caller falls back.
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    killSignal: 'SIGKILL',
    windowsHide: true,
  })

  if (result.error || result.status !== 0) return undefined

  return result.stdout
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
