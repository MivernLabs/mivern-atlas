import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']

const serverArgs = [
  'a b',
  '--scope',
  'inside',
  '--transport',
  'http',
  '',
  '--',
  '$* & | < > %TEST%',
]

const refs = { TOOLS_TOKEN: '${TOOLS_TOKEN}', OPTIONAL: '${OPTIONAL}' }

const hosts = [
  { host: 'codex', cli: 'Codex', path: '.codex/config.toml' },
  { host: 'gemini', cli: 'Gemini', path: '.gemini/settings.json' },
  { host: 'copilot', cli: 'Copilot', path: '.copilot/mcp-config.json' },
  {
    host: 'devin',
    cli: 'Devin',
    path:
      process.platform === 'win32'
        ? 'AppData/Roaming/devin/mcp_config.json'
        : '.config/devin/mcp_config.json',
  },
] as const

function hostWorkspace(spec: (typeof hosts)[number]) {
  const { host, path } = spec
  const fixture = workspace()
  const { home, run } = fixture
  expect(run(['init', ...userScope]).code).toBe(0)

  const file = join(home, path)
  const installs = join(home, '.atlas', 'mcp-installs.json')
  const manifest = join(home, '.atlas', 'atlas.json')

  const envArgs =
    host === 'copilot' ? ['--env', 'TOOLS_TOKEN', '--env', 'OPTIONAL'] : []

  const add = [
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    host,
    ...envArgs,
    '--',
    'node',
    ...serverArgs,
  ]

  const remove = ['mcp', 'remove', 'tools', ...userScope]

  function entries() {
    if (host === 'codex') {
      const config = Bun.TOML.parse(read(file)) as {
        mcp_servers?: Record<string, unknown>
      }

      return config.mcp_servers ?? {}
    }

    return json(file).mcpServers as Record<string, unknown>
  }

  function setCommand(command: string) {
    mkdirSync(dirname(file), { recursive: true })

    if (host === 'codex')
      writeFileSync(
        file,
        `[mcp_servers.tools]\ncommand = ${JSON.stringify(command)}\n`,
      )
    else save(file, { mcpServers: { tools: { command } } })
  }

  return {
    ...fixture,
    file,
    installs,
    manifest,
    add,
    remove,
    entries,
    setCommand,
  }
}

for (const spec of hosts) {
  const { host, cli } = spec

  test(`${host} writes only on apply, records the actual entry, repairs drift, and removes its entry`, () => {
    const {
      file,
      installs,
      manifest,
      run,
      calls,
      snapshot,
      add,
      remove,
      entries,
    } = hostWorkspace(spec)

    const before = snapshot()
    const preview = [...add]
    preview.splice(preview.indexOf('--'), 0, '--dry-run')
    const dryRun = run(preview)
    expect(dryRun.code).toBe(0)
    expect(dryRun.out).toContain('would install it')
    expect(snapshot()).toEqual(before)
    expect(calls()).toEqual([])

    const applied = run(add)
    expect(applied.err).toBe('')
    expect(applied.code).toBe(0)
    expect(applied.out).toContain(`MCP tools (${host})`)

    expect(entries()).toEqual({
      tools: {
        command: 'node',
        args: serverArgs,
        ...(host === 'copilot' && { env: refs }),
        ...(host === 'copilot' && { type: 'local', tools: ['*'] }),
        ...(host === 'devin' && { transport: 'stdio' }),
      },
    })

    expect(json(installs).installs).toEqual([
      expect.objectContaining({
        name: 'tools',
        host,
        file,
        scope: 'user',
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    ])

    for (const path of [manifest, file, installs])
      expect(read(path)).not.toContain('test-secret-value')

    const state = read(file)
    const ledger = read(installs)
    rmSync(file)
    const drift = run(['sync', '--check', ...userScope])
    expect(drift.code).toBe(3)
    expect(drift.out).toContain(`MCP tools (${host})`)
    expect(existsSync(file)).toBe(false)

    const doctor = run(['doctor', '--json', ...userScope])
    const diagnostics: DiagnosticJson[] = JSON.parse(doctor.out)

    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        file: '~/' + spec.path,
        message: expect.stringContaining(`MCP tools (${host})`),
      }),
    )

    expect(calls().map((argv) => argv[1])).toEqual(['add'])

    expect(run(['sync', ...userScope]).code).toBe(0)
    expect(read(file)).toBe(state)
    expect(read(installs)).toBe(ledger)

    // With matching contents and no local proof, inspection leaves the entry unowned.
    rmSync(installs)

    expect(run(['sync', '--check', ...userScope]).out).toContain(
      'no local ownership record',
    )

    writeFileSync(installs, ledger)

    const beforeRemove = snapshot()
    expect(run([...remove, '--dry-run']).out).toContain('would remove it')
    expect(snapshot()).toEqual(beforeRemove)
    expect(run(remove).code).toBe(0)
    expect(entries()).toEqual({})
    expect(json(installs).installs).toEqual([])
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'add', 'remove'])
  })

  test(`${host} leaves unrecorded conflicts and edited entries alone`, () => {
    const { run, file, installs, setCommand, add, remove, calls, snapshot } =
      hostWorkspace(spec)

    setCommand('manual')
    const before = snapshot()
    const conflict = run(add)
    expect(conflict.code).toBe(1)
    expect(conflict.err).toContain('Conflict.')
    expect(snapshot()).toEqual(before)
    expect(calls()).toEqual([])

    rmSync(file)
    expect(run(add).code).toBe(0)
    setCommand('edited')
    const after = read(file)
    const drift = run(['sync', '--check', ...userScope])
    expect(drift.code).toBe(1)
    expect(drift.err).toContain('Edited entry.')
    expect(run(remove).out).toContain('Left the edited entry in place')
    expect(read(file)).toBe(after)
    expect(json(installs).installs).toEqual([])
    expect(calls().map((argv) => argv[1])).toEqual(['add'])
  })

  test(`${host} replaces an owned entry and refuses a mismatched read-back`, () => {
    const { run, installs, add, calls, entries } = hostWorkspace(spec)
    expect(run(add).code).toBe(0)

    const replaced = [
      ...add.slice(0, add.indexOf('--') + 1),
      'node',
      'replacement.js',
    ]

    expect(run(replaced).out).toContain('Updated.')
    expect(entries().tools).toMatchObject({ args: ['replacement.js'] })

    const different = [...replaced, 'new-arg']
    const mismatch = run(different, { ATLAS_TEST_MCP_BAD_READBACK: '1' })

    expect(mismatch.code).toBe(1)
    expect(mismatch.err).toContain('different value for "args"')
    expect(json(installs).installs).toEqual([])
    const conflict = run(['sync', '--check', ...userScope])
    expect(conflict.err).toContain('Conflict.')

    expect(calls().map((argv) => argv[1])).toEqual(
      host === 'copilot'
        ? ['add', 'remove', 'add', 'remove', 'add']
        : ['add', 'add', 'add'],
    )
  })

  test(`${host} reports unavailable, nonzero and timed out writes`, () => {
    const { home, run, file, installs, add, calls, snapshot } =
      hostWorkspace(spec)

    const before = snapshot()
    const missing = run(add, { PATH: '' })
    expect(missing.code).toBe(1)
    expect(missing.err).toContain('Host unavailable.')
    expect(missing.err).toContain(`${cli} CLI is unavailable.`)
    expect(snapshot()).toEqual(before)
    expect(calls()).toEqual([])

    const initialConfig = existsSync(file) ? read(file) : undefined
    const preload = join(home, 'mcp-timeout.ts')

    writeFileSync(
      preload,
      `
      const timeout = AbortSignal.timeout.bind(AbortSignal)
      AbortSignal.timeout = (ms) => timeout(ms === 10_000 ? 1_500 : ms)
    `,
    )

    const failed = run(add, { ATLAS_TEST_MCP_STOP: 'add' })
    expect(failed.code).toBe(1)
    expect(failed.err).toContain(`${cli} CLI failed.`)
    expect(failed.err).toContain('host rejected')

    const stalled = run(
      ['sync', ...userScope],
      { ATLAS_TEST_MCP_HANG: 'add' },
      preload,
    )

    expect(stalled.code).toBe(1)
    expect(stalled.err).toContain(`${cli} CLI timed out.`)
    expect(stalled.err).toContain('Waiting for the host to respond.')
    expect(existsSync(file) ? read(file) : undefined).toBe(initialConfig)
    expect(existsSync(installs)).toBe(false)

    expect(run(['sync', ...userScope]).code).toBe(0)
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'add', 'add'])
  })
}
