import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { allHosts, hosts } from '../../src/hosts/index.ts'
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

test('groups skipped default hosts in human reports and preserves per-host JSON', () => {
  const { manifest, run, calls } = workspace()

  const supportedProjectHosts = new Set([
    'claude',
    'antigravity',
    'gemini',
    'cursor',
    'junie',
    'kiro',
    'amp',
    'factory',
    'muse',
    'opencode',
    'zed',
    'devin',
  ])

  const skippedHosts = allHosts.filter((id) => !supportedProjectHosts.has(id))

  const group = `Skipped ${skippedHosts.length} default hosts in project scope: ${skippedHosts.join(', ')}. Codex needs user scope. Copilot CLI needs user scope. Goose needs user scope. Cline needs user scope.`
  const added = run(['mcp', 'add', 'tools', '--', 'node', 'tools.js'])
  expect(added.code).toBe(0)
  expect(added.err).toBe('')
  expect(added.out).toContain(`MCP tools  ${group}`)
  expect(added.out).toContain('MCP tools (claude)')
  expect(added.out).not.toContain('Skipped default host.')

  expect(json(manifest).mcp.servers.tools).toEqual({
    command: 'node',
    args: ['tools.js'],
  })

  for (const args of [
    ['sync'],
    ['sync', '--check'],
    ['sync', '--diff'],
    ['doctor'],
  ]) {
    const report = run(args)

    expect(report.code).toBe(0)

    expect(
      report.out.split('\n').filter((line) => line.includes('Skipped ')),
    ).toEqual([expect.stringContaining(`tools  ${group}`)])

    expect(report.out).toContain('MCP tools (claude)')
  }

  const skipped = skippedHosts.map((host) => ({
    name: 'tools',
    host,
    ...(host === 'copilot' && { file: '.mcp.json' }),
    status: 'skipped',
    message:
      host === 'codex'
        ? 'Skipped default host. Atlas manages Codex MCP servers only in user scope and without environment references. Codex CLI stores literal environment values.'
        : host === 'copilot'
          ? 'Skipped default host. Copilot CLI writes MCP entries only in user scope. Copilot CLI reads the project .mcp.json shared with Claude Code.'
          : host === 'cline'
            ? 'Skipped default host. Cline CLI stores MCP servers in user scope. Use --scope user with Atlas.'
            : 'Skipped default host. Goose reads extensions only from its user config.yaml. Rerun with --scope user to manage Goose.',
  }))

  for (const flag of ['--check', '--diff']) {
    const report = run(['sync', flag, '--json'])

    expect(report.code).toBe(0)

    expect(
      JSON.parse(report.out).mcp.filter(
        ({ status }: { status: string }) => status === 'skipped',
      ),
    ).toEqual(skipped)
  }

  const doctor = run(['doctor', '--json'])
  expect(doctor.code).toBe(0)

  expect(
    JSON.parse(doctor.out).filter(({ message }: { message: string }) =>
      message.includes('Skipped default host.'),
    ),
  ).toEqual(
    skipped.map(({ host, file, message }) => ({
      ok: true,
      file: file ?? 'MCP',
      message: `MCP tools (${host}). ${message}`,
      level: 'info',
    })),
  )

  const unavailable = run(['sync', '--check'], { PATH: '' })
  expect(unavailable.code).toBe(0)
  expect(unavailable.err).toBe('')
  expect(unavailable.out).toContain('MCP tools (claude)')
  expect(unavailable.out).toContain('MCP tools (gemini)')
  expect(unavailable.out).toContain(`MCP tools  ${group}`)

  const removed = run(['mcp', 'remove', 'tools'])
  expect(removed.code).toBe(0)
  expect(removed.out).toContain('MCP tools (claude)')
  expect(removed.out).not.toContain('Skipped ')

  // Claude Code and Devin CLI write project entries through their CLIs.
  expect(calls().map((argv) => argv[1])).toEqual([
    'add',
    'add',
    'remove',
    'remove',
  ])
})

test.each([{ hosts: ['claude'] }, { hosts: [] }])(
  'uses project manifest hosts for an MCP add without --host ($hosts)',
  ({ hosts }) => {
    const { manifest, run, calls } = workspace()
    save(manifest, { ...json(manifest), hosts })

    const added = run(['mcp', 'add', 'tools', '--', 'node'])
    expect(added.code).toBe(0)
    expect(json(manifest).mcp.servers.tools).toEqual({ command: 'node' })

    expect(JSON.parse(run(['mcp', 'list', '--json']).out)).toMatchObject([
      { name: 'tools', hosts },
    ])

    expect(run(['sync', '--check']).code).toBe(0)
    expect(calls()).toHaveLength(hosts.length)
    expect(added.out).not.toContain('MCP tools (gemini)')
  },
)

// Each reason starts with the host's name, such as "Copilot CLI needs user
// scope." or "Gemini CLI is unavailable.", so the first word identifies it.
function expectReasonForEachHost(output: string): void {
  const line = output.split('\n').find((text) => text.includes('Skipped '))

  const match = /Skipped \d+ default hosts? in \w+ scope: ([^.]+)\. (.*)$/.exec(
    line ?? '',
  )

  expect(match).not.toBeNull()

  const [, named = '', reasons = ''] = match ?? []
  const sentences = reasons.split(/(?<=\.) /)

  for (const id of named.split(', ')) {
    const label = hosts.find((host) => host.id === id)?.name.split(' ')[0]

    expect({
      id,
      reason: sentences.some((s) => s.startsWith(`${label} `)),
    }).toEqual({
      id,
      reason: true,
    })
  }
}

test('names a reason for every skipped default host', () => {
  const { run } = workspace()
  const withoutEnv = run(['mcp', 'add', 'tools', '--dry-run', '--', 'node'])
  expect(withoutEnv.code).toBe(0)
  expectReasonForEachHost(withoutEnv.out)

  const withEnv = run([
    'mcp',
    'add',
    'tools',
    '--dry-run',
    '--env',
    'TOKEN',
    '--',
    'node',
  ])

  expect(withEnv.code).toBe(0)
  expectReasonForEachHost(withEnv.out)
  expect(withEnv.out).toContain('OpenCode needs a selection without')
})

test('groups two servers separately and keeps the profile host order', () => {
  const { home, run } = workspace()
  const scope = ['--scope', 'user']
  const manifest = join(home, '.atlas', 'atlas.json')
  expect(run(['init', ...scope]).code).toBe(0)
  save(manifest, { ...json(manifest), hosts: ['gemini', 'codex', 'claude'] })

  for (const name of ['tools', 'other']) {
    const result = run([
      'mcp',
      'add',
      name,
      ...scope,
      '--env',
      'TOKEN',
      '--',
      'node',
    ])

    expect(result.code).toBe(0)
  }

  const synced = run(['sync', ...scope])
  expect(synced.code).toBe(0)

  const suffix =
    'Skipped 2 default hosts in user scope: gemini, codex. Gemini needs a selection without environment references. Codex needs a selection without environment references.'

  expect(
    synced.out.split('\n').filter((line) => line.includes('Skipped ')),
  ).toEqual([
    expect.stringContaining(`MCP tools  ${suffix}`),
    expect.stringContaining(`MCP other  ${suffix}`),
  ])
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
