import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { version } from '../../package.json'
import { allHosts } from '../../src/hosts/index.ts'
import { childEnvironment, cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

function setup() {
  const cwd = fixture()
  const home = fixture()
  const preload = join(home, 'github.ts')

  const env = childEnvironment({
    HOME: home,
    USERPROFILE: home,
    PATH: '',
    CODEX_HOME: '',
    COPILOT_HOME: '',
    GH_TOKEN: 'fixture-token',
    GITHUB_TOKEN: '',
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    NO_COLOR: '',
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

    Object.defineProperty(performance, 'now', { value: () => 0 })
    globalThis.fetch = async (input) => {
      const { pathname } = new URL(input)
      const path = pathname.split('/contents/')[1]

      if (path === 'review') {
        await Bun.sleep(400)
        return Response.json([{ type: 'file', name: '1.0.0.json', path: 'review/1.0.0.json' }])
      }

      const data = {
        'review/1.0.0.json': JSON.stringify({
          schema: 1,
          name: 'review',
          version: '1.0.0',
          resources: [{ kind: 'instructions', path: 'rules.md' }],
        }),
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
    prepare,
    args: [process.execPath, '--preload', preload, cli, 'add', 'team/review'],
  }
}

test.skipIf(process.platform === 'win32')(
  'shows a colored spinner on a TTY and clears it before the final report',
  async () => {
    const { cwd, env, args, prepare } = setup()
    await prepare()

    const chunks: Buffer[] = []
    const exited = Promise.withResolvers<void>()

    const child = Bun.spawn(args, {
      cwd,
      env,
      terminal: {
        cols: 120,
        rows: 40,
        data(_terminal, bytes) {
          chunks.push(Buffer.from(bytes))
        },
        exit() {
          exited.resolve()
        },
      },
    })

    try {
      const [code] = await Promise.all([child.exited, exited.promise])
      expect(code).toBe(0)

      const trace = Buffer.concat(chunks).toString().replaceAll('\r\n', '\n')

      expect(trace).toContain(
        '\x1b[38;2;115;133;255m⠋\x1b[39m Resolving team/review from github.com/acme/guidance',
      )

      expect(trace).not.toContain('fixture-token')
      const final = trace.slice(trace.lastIndexOf('\x1b[0K') + '\x1b[0K'.length)

      expect(final).not.toContain('Resolving')

      expect(Bun.stripANSI(final)).toBe(
        `■ atlas ${version} · 2 packs pinned · ${allHosts.length} hosts\n✓ Selected team/review@1.0.0 and synced guidance.\n■ done in 0.00 s\n`,
      )
    } finally {
      child.terminal?.close()
    }
  },
)

test('slow GitHub work leaves both pipes byte-identical to the main branch report', async () => {
  const { cwd, env, args, prepare } = setup()
  await prepare()

  const result = Bun.spawnSync(args, {
    cwd,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  })

  expect(result.exitCode).toBe(0)

  expect(result.stdout.toString()).toBe(
    '\x1b[32m✓\x1b[39m \x1b[32mSelected\x1b[39m \x1b[1mteam/review@1.0.0\x1b[22m and synced guidance.\n',
  )

  const plain = setup()
  await plain.prepare()

  const uncolored = Bun.spawnSync([...plain.args, '--no-color'], {
    cwd: plain.cwd,
    env: plain.env,
    stdout: 'pipe',
    stderr: 'pipe',
  })

  expect(uncolored.exitCode).toBe(0)

  expect(Bun.stripANSI(result.stdout.toString())).toBe(
    uncolored.stdout.toString(),
  )

  const mark = '\x1b[38;2;115;133;255m■\x1b[39m'

  expect(result.stderr.toString()).toBe(
    `${mark} atlas ${version} · 2 packs pinned · ${allHosts.length} hosts\n${mark} done in 0.00 s\n`,
  )
})
