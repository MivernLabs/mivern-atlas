import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { childEnvironment } from '../support/child-environment.ts'
import { json, read, save, mcpFixtures } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

const add = [
  'mcp',
  'add',
  'tools',
  '--host',
  'claude',
  '--',
  'node',
  'tools.js',
]

const git = Bun.which('git')

test('skips unsupported default hosts in add, sync, check and doctor', () => {
  const { manifest, run, calls } = workspace()
  const added = run(['mcp', 'add', 'tools', '--', 'node', 'tools.js'])
  expect(added.code).toBe(0)
  expect(added.err).toBe('')
  expect(added.out).toContain('Skipped default host.')

  expect(json(manifest).mcp.servers.tools).toEqual({
    command: 'node',
    args: ['tools.js'],
  })

  expect(run(['sync']).code).toBe(0)
  expect(run(['sync', '--check']).code).toBe(0)

  const doctor = run(['doctor', '--json'])
  expect(doctor.code).toBe(0)

  expect(JSON.parse(doctor.out)).toContainEqual(
    expect.objectContaining({
      level: 'info',
      message: expect.stringContaining(
        'MCP tools (codex). Skipped default host.',
      ),
    }),
  )

  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})

test.skipIf(!git)(
  'a fresh Git clone accepts a matching committed entry as unowned',
  () => {
    const { cwd, home, run, runAt, calls } = workspace()
    expect(run(add).code).toBe(0)

    if (!git) throw new Error('Missing git.')

    const env = childEnvironment({
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: home,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
    })

    const gitInFixture = (...args: string[]) => {
      const result = Bun.spawnSync([git, ...args], { cwd, env })

      if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    }

    const clone = join(cwd, '..', 'clone')

    gitInFixture('init', '--quiet')
    gitInFixture('add', '.')

    gitInFixture(
      '-c',
      'user.name=Atlas Test',
      '-c',
      'user.email=atlas@example.test',
      'commit',
      '--quiet',
      '-m',
      'Select tools',
    )

    gitInFixture('clone', '--quiet', cwd, clone)

    const cloned = runAt(clone)
    const config = join(clone, '.mcp.json')
    const installs = join(clone, '.atlas', 'mcp-installs.json')
    const before = read(config)
    expect(existsSync(installs)).toBe(false)

    const check = cloned(['sync', '--check'], { PATH: '' })
    expect(check.code).toBe(0)

    expect(check.out).toContain(
      'Up to date. Atlas has no local ownership record.',
    )

    const doctor = cloned(['doctor', '--json'])
    expect(doctor.code).toBe(0)

    expect(JSON.parse(doctor.out)).toContainEqual(
      expect.objectContaining({
        file: '.mcp.json',
        level: 'ok',
        message: expect.stringContaining('no local ownership record'),
      }),
    )

    expect(cloned(add).code).toBe(0)
    expect(cloned(['mcp', 'remove', 'tools']).code).toBe(0)
    expect(read(config)).toBe(before)
    expect(existsSync(installs)).toBe(false)
    expect(calls().map((argv) => argv[1])).toEqual(['add'])
  },
)

test('a same-machine project copy points the user to the stale record and leaves both configs', () => {
  const { cwd, config, run, runAt, calls } = workspace()
  expect(run(add).code).toBe(0)

  const copy = join(cwd, '..', 'copy')
  cpSync(cwd, copy, { recursive: true })

  const copied = runAt(copy)
  const ledger = join(copy, '.atlas', 'mcp-installs.json')
  const copiedConfig = join(copy, '.mcp.json')
  const before = read(config)
  const check = copied(['sync', '--check'])

  expect(check.code).toBe(1)

  expect(check.err).toContain(
    'The install record for "tools" points to the old config',
  )

  expect(check.err).toContain(portablePath(config))
  expect(check.err).toContain(`Delete that record from ${portablePath(ledger)}`)
  expect(json(ledger).installs).toHaveLength(1)
  expect(read(copiedConfig)).toBe(before)
  expect(read(config)).toBe(before)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])

  save(ledger, { ...json(ledger), installs: [] })
  expect(copied(['sync', '--check']).code).toBe(0)
})

test('sync drops an edited retired record and reports the preserved entry once', () => {
  const { config, installs, manifest, run, calls } = workspace()
  expect(run(add).code).toBe(0)

  const selected = json(manifest)
  delete selected.mcp
  save(manifest, { ...selected, schema: 2 })

  const edited = json(config)
  edited.mcpServers.tools.args = ['manual.js']
  save(config, edited)

  const sync = run(['sync'])
  expect(sync.code).toBe(0)
  expect(sync.out).toContain('Left the edited entry in place')
  expect(json(config)).toEqual(edited)
  expect(json(installs).installs).toEqual([])
  expect(run(['sync']).out).not.toContain('Left the edited entry in place')
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})

test('a dangling CLAUDE_CONFIG_DIR fails the host line and lets guidance sync', () => {
  const { home, run, calls } = workspace()
  const actual = join(home, 'config')
  const link = join(home, 'custom-claude')
  const guide = join(home, '.claude', 'CLAUDE.md')
  const manifest = join(home, '.atlas', 'atlas.json')
  const scope = ['--scope', 'user']
  const env = { CLAUDE_CONFIG_DIR: link }
  mkdirSync(actual)
  symlinkSync(actual, link, process.platform === 'win32' ? 'junction' : 'dir')

  expect(run(['init', ...scope]).code).toBe(0)
  save(manifest, { ...json(manifest), hosts: ['claude'] })

  const userAdd = ['mcp', 'add', 'tools', ...scope, '--', 'node']
  expect(run(userAdd, env).code).toBe(0)
  expect(existsSync(join(actual, '.claude.json'))).toBe(true)

  rmSync(actual, { recursive: true })
  rmSync(guide)
  const synced = run(['sync', ...scope], env)

  expect(synced.code).toBe(1)
  expect(synced.err).toContain('Cannot use CLAUDE_CONFIG_DIR')
  expect(existsSync(guide)).toBe(true)

  const doctor = run(['doctor', ...scope, '--json'], env)
  expect(doctor.code).toBe(1)

  const rows = JSON.parse(doctor.out).filter(
    ({ message }: { message: string }) => message.includes('CLAUDE_CONFIG_DIR'),
  )

  expect(rows).toEqual([
    expect.objectContaining({
      file: '~/custom-claude',
      level: 'fail',
      message: expect.stringContaining('MCP tools (claude)'),
    }),
  ])

  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})
