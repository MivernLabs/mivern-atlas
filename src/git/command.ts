import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { inside, tryPhysicalPath } from '../files/index.ts'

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

function executable(
  name: 'git' | 'gh',
  cwd: string,
  path: string,
  root?: string,
): string | undefined {
  if (!path) return undefined

  const found = Bun.which(name, { PATH: path, cwd })

  if (!found) return undefined

  const resolved = tryPhysicalPath(found)

  if (!resolved || !root) return resolved

  const real = tryPhysicalPath(root) ?? root

  return !inside(real, resolved) && !inside(root, found) ? resolved : undefined
}

export type CommandResult =
  { kind: 'ok'; stdout: Buffer } | { kind: 'missing' | 'failed' | 'timeout' }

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
  // Bun on Windows probes relative PATH entries from the parent process's
  // directory. Anchor them before lookup so the child cwd governs on every OS.
  const directories: string[] = []

  for (const entry of (environment.PATH ?? '').split(delimiter)) {
    // A drive-relative path can consult the parent's per-drive cwd on Windows.
    if (
      !entry ||
      (process.platform === 'win32' && /^[a-z]:(?![\\/])/i.test(entry))
    )
      continue

    const directory = resolve(cwd, entry)

    if (!directory.includes(delimiter)) directories.push(directory)
  }

  environment.PATH = directories.join(delimiter)
  const command = executable(name, cwd, environment.PATH, projectRoot)

  if (signal.aborted) return { kind: 'timeout' }
  if (!command || !isAbsolute(command)) return { kind: 'missing' }

  const windows = process.platform === 'win32'

  const child = spawn(command, name === 'git' ? [...readOnly, ...args] : args, {
    cwd,
    env: environment,
    detached: !windows,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })

  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let failure: 'failed' | 'timeout' | undefined

    const stop = (reason: 'failed' | 'timeout') => {
      if (failure) return

      failure = reason
      const pid = child.pid

      if (pid !== undefined) {
        if (windows) {
          const system = process.env.SystemRoot ?? 'C:\\Windows'

          spawnSync(
            join(system, 'System32', 'taskkill.exe'),
            ['/pid', String(pid), '/t', '/f'],
            {
              stdio: 'ignore',
              timeout: 3000,
              windowsHide: true,
            },
          )
        } else {
          try {
            process.kill(-pid, 'SIGKILL')
          } catch {
            // The group may already have exited.
          }
        }

        child.kill('SIGKILL')
      }

      child.stdout?.destroy()
    }

    const abort = () => stop('timeout')
    signal.addEventListener('abort', abort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => {
      size += chunk.length

      if (size > maxBuffer) stop('failed')
      else chunks.push(chunk)
    })

    child.on('error', () => {
      failure ??= 'failed'
    })

    child.on('close', (code) => {
      signal.removeEventListener('abort', abort)

      if (failure || code !== 0) resolve({ kind: failure ?? 'failed' })
      else resolve({ kind: 'ok', stdout: Buffer.concat(chunks, size) })
    })
  })
}

export function toolEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  if (process.platform !== 'win32') return { ...env }

  return Object.fromEntries(
    Object.entries(env).map(([name, value]) => [name.toUpperCase(), value]),
  )
}
