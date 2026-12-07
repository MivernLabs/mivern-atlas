import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from './child-environment.ts'
import { cli, fixture } from './cli.ts'

export function setup() {
  const cwd = fixture()
  const home = fixture()
  const preload = join(home, 'github.ts')

  const env = childEnvironment({
    HOME: home,
    GH_CONFIG_DIR: home,
    USERPROFILE: home,
    PATH: '',
    CODEX_HOME: '',
    COPILOT_HOME: '',
    GH_TOKEN: 'fixture-token',
    GITHUB_TOKEN: '',
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    NO_COLOR: '',
    NODE_DISABLE_COLORS: undefined,
    FORCE_COLOR: '1',
    CI: undefined,
  })

  const init = Bun.spawnSync([process.execPath, cli, 'init'], { cwd, env })
  expect(init.exitCode).toBe(0)
  const sha = 'a'.repeat(40)
  const source = { repo: 'acme/guidance', ref: sha }
  const manifest = Bun.file(join(cwd, 'atlas.json'))

  writeFileSync(
    preload,
    `
    import { createHash } from 'node:crypto'
    import { setTimeout } from 'node:timers/promises'
    import { warnLeftLockFolder } from ${JSON.stringify(join(dirname(cli), 'files/lock-moves.ts'))}
    import { writeStdoutLine } from ${JSON.stringify(join(dirname(cli), 'terminal/index.ts'))}

    Object.defineProperty(performance, 'now', { value: () => 0 })
    globalThis.fetch = async (input, { signal } = {}) => {
      const { pathname } = new URL(input)
      const path = pathname.split('/contents/')[1]

      if (pathname.includes('/git/trees/')) {
        await setTimeout(300, undefined, { signal })
        return Response.json({ truncated: false, tree: [] })
      }

      if (pathname.endsWith('/contents')) {
        await setTimeout(300, undefined, { signal })
        return Response.json([{ type: 'dir', name: 'review', path: 'review' }])
      }

      if (path === 'review') {
        const delay = Number(process.env.ATLAS_FIXTURE_DELAY ?? 400)
        if (delay > 0) await setTimeout(delay, undefined, { signal })
        if (process.env.ATLAS_FIXTURE_FAILURE) return new Response(null, { status: 503 })
        if (process.env.ATLAS_FIXTURE_WARNING) {
          warnLeftLockFolder('fixture-lock', 'it still holds files')
          await setTimeout(160, undefined, { signal })
          writeStdoutLine('Fixture status')
        }
        return Response.json([{ type: 'file', name: '1.0.0.json', path: 'review/1.0.0.json' }])
      }

      if (pathname.includes('/git/commits/')) {
        return Response.json({ sha: pathname.split('/').at(-1) })
      }

      if (path === 'skills/react') {
        await setTimeout(300, undefined, { signal })
        return Response.json([{ type: 'file', name: 'SKILL.md', path: 'skills/react/SKILL.md' }])
      }

      const data = {
        'review/1.0.0.json': JSON.stringify({
          schema: 1,
          name: 'review',
          version: '1.0.0',
          resources: [{ kind: 'instructions', path: 'rules.md' }],
        }),
        'skills/react/SKILL.md': '---\\nname: react\\ndescription: A test skill\\n---\\n',
        'review/rules.md': '# Team review\\n',
      }[path]

      if (data === undefined) return new Response(null, { status: 404 })

      const bytes = Buffer.from(data)
      const sha = createHash('sha1').update('blob ' + bytes.length + '\\0').update(bytes).digest('hex')

      return Response.json({ type: 'file', path, size: bytes.length, encoding: 'base64', content: bytes.toString('base64'), sha })
    }
    `,
  )

  const prepare = async () => {
    const data = await manifest.json()

    await Bun.write(
      manifest,
      JSON.stringify({ ...data, sources: { team: source } }),
    )
  }

  return {
    cwd,
    env,
    preload,
    prepare,
    args: [process.execPath, '--preload', preload, cli, 'add', 'team/review'],
  }
}

const hideCursor = '\x1b[?25l'
const showCursor = '\x1b[?25h'
export const clearRow = '\x1b[1G\x1b[0K'
export const frameText = 'Resolving team/review from github.com/acme/guidance'

export async function runPty(
  args: string[],
  fixture: Pick<ReturnType<typeof setup>, 'cwd' | 'env'>,
  options: {
    cols?: number
    signal?: 'SIGINT' | 'SIGTERM' | 'SIGHUP'
    hangup?: true
  } = {},
) {
  const chunks: Buffer[] = []
  const exited = Promise.withResolvers<void>()
  let interrupted = false

  const child = Bun.spawn(args, {
    cwd: fixture.cwd,
    env: fixture.env,
    timeout: 4000,
    killSignal: 'SIGKILL',
    terminal: {
      cols: options.cols ?? 120,
      rows: 40,
      data(terminal, bytes) {
        chunks.push(Buffer.from(bytes))

        const shouldInterrupt =
          (options.signal || options.hangup) &&
          !interrupted &&
          Buffer.concat(chunks).includes(frameText)

        if (shouldInterrupt) {
          interrupted = true

          if (options.hangup) {
            terminal.close()
            exited.resolve()
          } else child.kill(options.signal)
        }
      },
      exit() {
        exited.resolve()
      },
    },
  })

  try {
    const [code] = await Promise.all([child.exited, exited.promise])
    const trace = Buffer.concat(chunks).toString().replaceAll('\r\n', '\n')

    return { code, trace }
  } finally {
    if (!options.hangup || !interrupted) child.terminal?.close()
  }
}

export function afterSpinner(trace: string): string {
  expect(trace).toContain(hideCursor)
  expect(trace).toContain(showCursor)

  return trace.split(showCursor).at(-1) ?? ''
}

export function expectNoSpinner(trace: string): void {
  expect(trace).not.toContain(hideCursor)
  expect(trace).not.toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/)
}

export function writeProgressProbe(preload: string): void {
  // JSON handlers do no GitHub work, and offline sync rejects a cache miss.
  // Inject work into the handlers to exercise their shared dispatch gate.
  writeFileSync(
    preload,
    `
  Bun.plugin({
    name: 'progress probe',
    setup(build) {
      build.onLoad({ filter: /\\/cli\\/commands\\/index\\.ts$/ }, () => ({
        loader: 'js',
        contents: \`
          globalThis.fetch = async () => {
            await Bun.sleep(320)
            return new Response()
          }
          async function probe(_invocation, _project, _started, progress) {
            await progress(async onProgress => {
              onProgress?.('Probe network work')
              await fetch('https://api.github.com/')
            })
            process.stdout.write('probe finished' + String.fromCharCode(10))
          }
          export { probe as runSync, probe as runDoctor, probe as runAdd,
            probe as runInit, probe as runImport, probe as runRemove, probe as runScope,
            probe as runSource, probe as runHosts, probe as runPacks, probe as runPack,
            probe as runSkill,
            probe as runUpdate, probe as runRules, probe as runExplain,
            probe as runMcp }
        \`,
      }))
    },
  })
  `,
  )
}
