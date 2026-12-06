import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { githubFixtureEnvironment } from './child-environment.ts'
import { cli, fixture } from './cli.ts'

type PickerFixture = ReturnType<typeof pickerFixture>

export function pickerFixture({ initialize = true } = {}) {
  const cwd = fixture()
  const home = fixture()
  const stdout = join(home, 'stdout')
  const preload = join(home, 'capture.ts')

  const env = githubFixtureEnvironment(home, {
    PATH: process.env.PATH,
    CODEX_HOME: undefined,
    CI: undefined,
    FORCE_COLOR: undefined,
    NO_COLOR: undefined,
    TERM: 'xterm-256color',
  })

  // Bun attaches all three descriptors to one PTY. Keep stdout's TTY
  // properties while capturing writes so the test can assert both streams.
  writeFileSync(
    preload,
    `
    import { appendFileSync } from 'node:fs'
    console.log = (text) => appendFileSync(${JSON.stringify(stdout)}, text + String.fromCharCode(10))
    process.stdout.write = (chunk) => {
      appendFileSync(${JSON.stringify(stdout)}, chunk)
      return true
    }
  `,
  )

  const run = (...args: string[]) => {
    const child = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })

    return {
      code: child.exitCode,
      stdout: child.stdout.toString(),
      stderr: child.stderr.toString(),
    }
  }

  if (initialize) expect(run('init').code).toBe(0)

  return { cwd, home, env, preload, stdout, run }
}

export async function runPickerPty(
  { cwd, home, env, preload, stdout }: PickerFixture,
  args: string[],
  options: {
    columns?: number
    rows?: number
    hangup?: true
    env?: NodeJS.ProcessEnv
    onFrame?: (trace: string) => string | undefined
    preload?: string
    stdinPipe?: boolean
  } = {},
) {
  writeFileSync(stdout, '')
  const chunks: Buffer[] = []
  const closed = Promise.withResolvers<void>()
  let hungUp = false
  const base = [process.execPath, '--preload', preload]

  if (options.preload) base.push('--preload', options.preload)

  const command = [...base, cli, ...args]

  const child = Bun.spawn(
    options.stdinPipe
      ? ['/bin/sh', '-c', 'exec "$@" </dev/null', 'atlas', ...command]
      : command,
    {
      cwd,
      env: options.preload
        ? githubFixtureEnvironment(home, { ...env, ...options.env, PATH: '' })
        : { ...env, ...options.env },
      timeout: 4000,
      killSignal: 'SIGKILL',
      terminal: {
        cols: options.columns ?? 125,
        rows: options.rows ?? 32,
        data(terminal, data) {
          chunks.push(Buffer.from(data))
          const trace = Bun.stripANSI(Buffer.concat(chunks).toString())

          if (
            options.hangup &&
            !hungUp &&
            trace.includes('esc/ctrl+c cancel')
          ) {
            hungUp = true
            terminal.close()
            closed.resolve()

            return
          }

          const keys = options.onFrame?.(trace)

          if (keys !== undefined) terminal.write(keys)
        },
        exit() {
          closed.resolve()
        },
      },
    },
  )

  try {
    const [code] = await Promise.all([child.exited, closed.promise])

    return {
      code,
      stderr: Buffer.concat(chunks).toString().replaceAll('\r\n', '\n'),
      stdout: readFileSync(stdout, 'utf8'),
    }
  } finally {
    if (!hungUp) child.terminal?.close()
  }
}

export function sendAfterPrompt(keys: string, beforeSend?: () => void) {
  let sent = false

  return (trace: string): string | undefined => {
    if (sent || !trace.includes('esc/ctrl+c cancel')) return undefined

    sent = true
    beforeSend?.()

    return keys
  }
}

export function snapshotPicks(cwd: string): string[] {
  return ['atlas.json', 'atlas.lock.json', 'AGENTS.md', 'web/AGENTS.md']
    .map((file) => join(cwd, file))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'))
}
