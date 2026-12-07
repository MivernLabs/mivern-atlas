import { spawn, spawnSync } from 'node:child_process'
import { delimiter, join, resolve } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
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
  | { kind: 'ok'; stdout: Buffer }
  | { kind: 'missing' }
  | { kind: 'failed' | 'timeout'; stderr?: Buffer }

export async function runExecutable(options: {
  command: string
  cwd: string
  args: readonly string[]
  env: NodeJS.ProcessEnv
  signal: AbortSignal
  maxBuffer: number
  stderrTail?: number
}): Promise<CommandResult> {
  const { command, cwd, args, env, signal, maxBuffer, stderrTail } = options

  if (signal.aborted) return { kind: 'timeout' }

  const windows = process.platform === 'win32'

  let child: ReturnType<typeof spawn>

  try {
    child = spawn(command, args, {
      cwd,
      env,
      detached: !windows,
      stdio: ['ignore', 'pipe', stderrTail === undefined ? 'ignore' : 'pipe'],
      windowsHide: true,
    })
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return { kind: 'failed' }
  }

  return new Promise((resolveResult) => {
    const chunks: Buffer[] = []
    let size = 0
    let stderr: Buffer | undefined
    let failure: 'failed' | 'timeout' | undefined
    let settled = false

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
      child.stderr?.destroy()
    }

    const abort = () => stop('timeout')
    signal.addEventListener('abort', abort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => {
      size += chunk.length

      if (size > maxBuffer) stop('failed')
      else chunks.push(chunk)
    })

    if (stderrTail !== undefined) {
      child.stderr?.on('data', (chunk: Buffer) => {
        if (chunk.length >= stderrTail) {
          stderr = Buffer.from(chunk.subarray(-stderrTail))

          return
        }

        const previous = stderr?.subarray(-(stderrTail - chunk.length))
        stderr = previous ? Buffer.concat([previous, chunk]) : chunk
      })
    }

    const finish = (code: number | null) => {
      if (settled) return

      settled = true
      signal.removeEventListener('abort', abort)

      if (failure || code !== 0)
        resolveResult({
          kind: failure ?? 'failed',
          ...(stderr === undefined ? {} : { stderr }),
        })
      else resolveResult({ kind: 'ok', stdout: Buffer.concat(chunks, size) })
    }

    child.on('error', () => {
      const started = child.pid !== undefined
      stop('failed')

      if (!started) finish(null)
    })

    child.once('close', finish)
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
