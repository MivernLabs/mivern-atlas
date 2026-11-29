import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { version } from '../../package.json'
import { atlasBanner } from '../../src/cli/atlas-banner.ts'
import { allHosts } from '../../src/hosts/index.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

function environment(home: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    TERM: 'xterm-256color',
    PATH: '',
    CODEX_HOME: '',
    COPILOT_HOME: '',
    COLORTERM: 'truecolor',
    NO_COLOR: '',
    FORCE_COLOR: '1',
  }
}

test('pipes retain the bare version and send the operation header and timing to stderr', () => {
  const cwd = fixture()
  const home = fixture()
  const env = environment(home)

  function run(...args: string[]) {
    const result = Bun.spawnSync([process.execPath, cli, ...args], { cwd, env })

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }

  expect(run('--version')).toEqual({
    code: 0,
    stdout: version + '\n',
    stderr: '',
  })

  expect(run('--color', '--version').stdout).toBe(version + '\n')
  expect(run().stdout).not.toContain(atlasBanner)
  const symbols = terminalSymbols(true)

  function expectReport(
    result: ReturnType<typeof run>,
    packs: number,
    hosts = allHosts.length,
  ) {
    expect(result.code).toBe(0)
    expect(result.stdout).not.toContain('[atlas]')
    expect(result.stdout).not.toContain(atlasBanner)
    const lines = result.stderr.trimEnd().split('\n')

    expect(lines[0]).toBe(
      `[atlas] atlas ${version} ${symbols.info} ${packs} packs pinned ${symbols.info} ${hosts} hosts`,
    )

    expect(lines.at(-1)).toMatch(/^\[atlas\] done in \d+\.\d s$/)
  }

  expectReport(run('init'), 1)
  mkdirSync(join(cwd, 'web'))
  expectReport(run('add', 'react', '--path', 'web'), 2)
  expectReport(run('update'), 2)
  rmSync(join(cwd, 'atlas.lock.json'))
  const sync = run('sync')
  expectReport(sync, 2)
  expect(sync.stdout).toContain('\x1b[2mupdated\x1b[22m')
  expect(sync.stdout).toContain('\x1b[2munchanged\x1b[22m')

  const rows = Bun.stripANSI(sync.stdout)
    .split('\n')
    .filter((line) => / (updated|unchanged)$/.test(line))

  expect(rows.length).toBeGreaterThan(2)

  expect(
    new Set(
      rows.map((row) =>
        Bun.stringWidth(row.replace(/(?:updated|unchanged)$/, '')),
      ),
    ).size,
  ).toBe(1)

  expectReport(run('remove', 'react', '--path', 'web'), 1)

  expect(run('sync', '--dry-run').stderr).toBe('')

  for (const command of ['doctor', 'hosts']) {
    const result = run(command, '--json')
    expect(result.stderr).toBe('')
    expect(Array.isArray(JSON.parse(result.stdout))).toBe(true)
  }

  const rejected = run('sync', '--json')
  expect(rejected.code).toBe(2)
  expect(rejected.stderr).not.toContain('[atlas]')

  const personal = ['--scope', 'user', '--home', home]
  mkdirSync(join(home, '.codex'))
  expectReport(run('init', ...personal), 0, 1)
})

test.skipIf(process.platform === 'win32')(
  'TTY brand shows the exact banner only on version, bare Atlas and first init',
  async () => {
    const cwd = fixture()
    const home = fixture()
    const env = environment(home)

    async function run(args: string[], overrides: NodeJS.ProcessEnv = {}) {
      const chunks: Buffer[] = []
      const exited = Promise.withResolvers<void>()

      const child = Bun.spawn([process.execPath, cli, ...args], {
        cwd,
        env: { ...env, ...overrides },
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

        return Buffer.concat(chunks).toString().replaceAll('\r\n', '\n')
      } finally {
        child.terminal?.close()
      }
    }

    const tagline = `atlas ${version} · versioned rules and skills for supported coding agents\n`
    const colored = await run(['--version'])
    expect(colored).toContain('\x1b[38;2;115;133;255m')
    expect(Bun.stripANSI(colored)).toBe(`${atlasBanner}■ ${tagline}`)

    expect(await run(['--version'], { NO_COLOR: '1' })).toBe(
      `[atlas] ${tagline}`,
    )

    expect(await run(['--version', '--no-color'])).toBe(`[atlas] ${tagline}`)
    expect(await run(['--version', '--json'])).toBe(version + '\n')
    expect(await run(['--help'])).not.toContain(atlasBanner)

    expect(Bun.stripANSI(await run([]))).toStartWith(
      `${atlasBanner}■ ${tagline}`,
    )

    expect(Bun.stripANSI(await run(['init']))).toStartWith(
      `${atlasBanner}■ ${tagline}`,
    )

    const again = await run(['init'], { COLORTERM: '' })
    expect(again).not.toContain(atlasBanner)
    expect(again).toContain('\x1b[34m■\x1b[39m')
    const sync = await run(['sync'], { NO_COLOR: '1' })
    expect(sync).toStartWith(`[atlas] atlas ${version} · 1 packs pinned`)
    expect(sync).not.toContain('\x1b[')
    expect(sync).toMatch(/\[atlas\] done in \d+\.\d s\n$/)
  },
)
