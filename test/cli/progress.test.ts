import { existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { version } from '../../package.json'
import { allHosts } from '../../src/hosts/index.ts'
import { cliSupport } from '../support/index.ts'
import {
  afterSpinner,
  clearRow,
  expectNoSpinner,
  writeProgressProbe,
  frameText,
  runPty,
  setup,
} from '../support/cli-progress.ts'

const { cli, removeFixtures } = cliSupport

afterEach(removeFixtures)

const ptyTest = test.skipIf(process.platform === 'win32')

ptyTest(
  'shows a colored spinner on a TTY and clears it before the final report',
  async () => {
    const project = setup()
    await project.prepare()

    const { code, trace } = await runPty(project.args, {
      cwd: project.cwd,
      env: project.env,
    })

    expect(code).toBe(0)
    expect(trace).toContain(`\x1b[38;2;115;133;255m⠋\x1b[39m ${frameText}`)
    expect(trace).not.toContain('fixture-token')
    const final = afterSpinner(trace)

    expect(final).toStartWith(clearRow)

    expect(Bun.stripANSI(final)).toBe(
      `■ atlas ${version} · 2 packs pinned · ${allHosts.length} hosts\n✓ Selected team/review@1.0.0 and synced guidance.\n■ done in 0.00 s\n`,
    )
  },
)

ptyTest(
  'clears the spinner row before Atlas writes to stderr and stdout mid-spin',
  async () => {
    const project = setup()
    await project.prepare()

    const { code, trace } = await runPty(project.args, {
      cwd: project.cwd,
      env: { ...project.env, ATLAS_FIXTURE_WARNING: '1' },
    })

    expect(code).toBe(0)
    expect(trace).toContain(frameText)
    expect(trace).toContain(`${clearRow}Warning: Atlas left the lock folder`)
    expect(trace).toContain(`${clearRow}Fixture status\n`)
  },
)

ptyTest('shows a spinner only on stderr when stdout is piped', async () => {
  const project = setup()
  await project.prepare()
  const path = join(project.cwd, 'stdout')

  const { code, trace } = await runPty(
    [
      '/bin/bash',
      '-o',
      'pipefail',
      '-c',
      '"$@" | /bin/cat > "$ATLAS_STDOUT"',
      'atlas-test',
      ...project.args,
    ],
    { cwd: project.cwd, env: { ...project.env, ATLAS_STDOUT: path } },
  )

  expect(code).toBe(0)
  expect(trace).toContain(frameText)
  expect(afterSpinner(trace)).not.toContain('Selected')
  const stdout = await Bun.file(path).text()

  expectNoSpinner(stdout)

  expect(Bun.stripANSI(stdout)).toBe(
    '✓ Selected team/review@1.0.0 and synced guidance.\n',
  )
})

for (const [label, variables, flags, plain] of [
  ['NO_COLOR', { NO_COLOR: '1' }, [], true],
  ['--no-color', {}, ['--no-color'], true],
  ['--color over NO_COLOR', { NO_COLOR: '1' }, ['--color'], false],
  ['NODE_DISABLE_COLORS', { NODE_DISABLE_COLORS: '1' }, [], false],
] as const) {
  ptyTest(
    `avoids Bun color warnings with ${label} and FORCE_COLOR`,
    async () => {
      const project = setup()
      await project.prepare()

      const { code, trace } = await runPty([...project.args, ...flags], {
        cwd: project.cwd,
        env: { ...project.env, ...variables },
      })

      expect(code).toBe(0)
      expect(trace).not.toContain("Warning: The '")
      expect(Bun.stripANSI(trace)).toContain(`⠋ ${frameText}`)

      if (plain) {
        expect(trace).toContain(`⠋ ${frameText}`)
        expect(trace).not.toMatch(/\x1b\[[\d;]*m/)
      } else {
        expect(trace).toContain(`\x1b[38;2;115;133;255m⠋\x1b[39m ${frameText}`)
      }
    },
  )
}

ptyTest('restores the cursor before reporting an HTTP failure', async () => {
  const project = setup()
  await project.prepare()

  const { code, trace } = await runPty(project.args, {
    cwd: project.cwd,
    env: { ...project.env, ATLAS_FIXTURE_FAILURE: '1' },
  })

  expect(code).toBe(1)
  expect(trace).toContain(frameText)
  expect(afterSpinner(trace)).toStartWith(clearRow)
  expect(afterSpinner(trace)).toContain('HTTP 503')
})

for (const [signal, status] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const) {
  ptyTest(`${signal} stops progress and releases the write lock`, async () => {
    const project = setup()
    await project.prepare()

    const { code, trace } = await runPty(
      project.args,
      {
        cwd: project.cwd,
        env: { ...project.env, ATLAS_FIXTURE_DELAY: '5000' },
      },
      { signal },
    )

    expect(code).toBe(status)
    expect(trace).toContain(frameText)

    if (signal === 'SIGHUP') expect(trace).not.toContain('\x1b[?25h')
    else expect(afterSpinner(trace)).toBe(clearRow)

    expect(existsSync(join(project.cwd, '.atlas', '.write-lock'))).toBe(false)
  })
}

ptyTest(
  'closing the terminal aborts progress and releases the write lock',
  async () => {
    const project = setup()
    await project.prepare()

    const { code, trace } = await runPty(
      project.args,
      {
        cwd: project.cwd,
        env: { ...project.env, ATLAS_FIXTURE_DELAY: '5000' },
      },
      { hangup: true },
    )

    expect(trace).toContain(frameText)
    expect(code).toBe(129)
    expect(existsSync(join(project.cwd, '.atlas', '.write-lock'))).toBe(false)
  },
)

ptyTest(
  'writes no spinner bytes for a fast GitHub request on a TTY',
  async () => {
    const project = setup()
    await project.prepare()

    const { code, trace } = await runPty(project.args, {
      cwd: project.cwd,
      env: { ...project.env, ATLAS_FIXTURE_DELAY: '60' },
    })

    expect(code).toBe(0)
    expectNoSpinner(trace)
  },
)

ptyTest(
  'leaves two columns for the Ctrl+C echo on a 30-column TTY',
  async () => {
    const project = setup()
    await project.prepare()

    const { code, trace } = await runPty(
      project.args,
      { cwd: project.cwd, env: project.env },
      { cols: 30 },
    )

    const rendered = trace.match(/\x1b\[\?2026h(.*?)\x1b\[\?2026l/)?.[1] ?? ''

    expect(code).toBe(0)
    expect(Bun.stringWidth(rendered)).toBe(27)
  },
)

ptyTest('shows progress for an uncached GitHub skill during sync', async () => {
  const project = setup()
  const base = project.args.slice(0, -2)
  const { cwd, env } = project

  const added = Bun.spawnSync(
    [
      ...base,
      'skill',
      'add',
      'https://github.com/acme/guidance',
      '--path',
      'skills/react',
      '--ref',
      'a'.repeat(40),
      '--host',
      'codex',
    ],
    { cwd, env },
  )

  expect(added.exitCode).toBe(0)

  renameSync(
    join(cwd, '.atlas', 'skill-cache'),
    join(cwd, '.atlas', 'saved-skill-cache'),
  )

  const dryRun = await runPty([...base, 'sync', '--dry-run'], { cwd, env })
  expect(dryRun.code).toBe(0)
  expectNoSpinner(dryRun.trace)

  const sync = await runPty([...base, 'sync'], { cwd, env })
  expect(sync.code).toBe(0)
  expect(Bun.stripANSI(sync.trace)).toContain('⠋ Downloading the react skill')
  expect(afterSpinner(sync.trace)).toStartWith(clearRow)

  // Remove syncs the remaining skills, so it downloads the skill again.
  rmSync(join(cwd, '.atlas', 'skill-cache'), { recursive: true })
  const remove = await runPty([...base, 'remove', 'core'], { cwd, env })
  expect(remove.code).toBe(0)
  expect(Bun.stripANSI(remove.trace)).toContain('⠋ Downloading the react skill')
  expect(afterSpinner(remove.trace)).toStartWith(clearRow)
})

ptyTest(
  'dispatch suppresses progress for dry runs, JSON and offline commands even if a handler reports work',
  async () => {
    const { cwd, env, preload } = setup()

    writeProgressProbe(preload)

    for (const args of [
      ['sync', '--dry-run'],
      ['import', '--dry-run'],
      ['update', '--dry-run'],
      ['doctor', '--json'],
      ['packs', '--json'],
      ['rules', '--json'],
      ['import', '--json'],
      ['sync', '--offline'],
      ['packs', '--offline'],
      ['explain'],
      ['mcp', 'serve'],
      ['sync'],
    ]) {
      const { code, trace } = await runPty(
        [process.execPath, '--preload', preload, cli, ...args],
        { cwd, env },
      )

      if (code !== 0) throw new Error(trace)

      expect(trace).toContain('probe finished')

      // A control run confirms the stub reaches the real progress wrapper.
      if (args.length === 1 && args[0] === 'sync') {
        expect(trace).toContain('Probe network work')
      } else expectNoSpinner(trace)
    }
  },
  15_000,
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
