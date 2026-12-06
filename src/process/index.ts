import { spawn, spawnSync } from 'node:child_process'
import { delimiter, join, resolve } from 'node:path'
import { inside, tryPhysicalPath } from '../files/index.ts'

export function executable(
  name: string,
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

export function executablePath(cwd: string, path: string): string {
  // Bun on Windows probes relative PATH entries from the parent process's
  // directory. Anchor them before lookup so the child cwd governs on every OS.
  const directories: string[] = []

  for (const entry of path.split(delimiter)) {
    // A drive-relative path can consult the parent's per-drive cwd on Windows.
    if (
      !entry ||
      (process.platform === 'win32' && /^[a-z]:(?![\\/])/i.test(entry))
    )
      continue

    const directory = resolve(cwd, entry)

    if (!directory.includes(delimiter)) directories.push(directory)
  }

  return directories.join(delimiter)
}

export type CommandResult =
  { kind: 'ok'; stdout: Buffer } | { kind: 'missing' | 'failed' | 'timeout' }

export async function runExecutable(options: {
  command: string
  cwd: string
  args: readonly string[]
  env: NodeJS.ProcessEnv
  signal: AbortSignal
  maxBuffer: number
}): Promise<CommandResult> {
  const { command, cwd, args, env, signal, maxBuffer } = options

  if (signal.aborted) return { kind: 'timeout' }

  const windows = process.platform === 'win32'

  const child = spawn(command, args, {
    cwd,
    env,
    detached: !windows,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })

  return new Promise((resolveResult) => {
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

      if (failure || code !== 0) resolveResult({ kind: failure ?? 'failed' })
      else resolveResult({ kind: 'ok', stdout: Buffer.concat(chunks, size) })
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
