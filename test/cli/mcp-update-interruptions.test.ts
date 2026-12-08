import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']

function installed(host: 'codex' | 'gemini' | 'cline') {
  const fixture = workspace()
  const { run, home } = fixture
  expect(run(['init', ...userScope]).code).toBe(0)

  const add = [
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    host,
    '--',
    'node',
  ]

  expect(run([...add, 'old.js']).code).toBe(0)

  const files = {
    codex: '.codex/config.toml',
    gemini: '.gemini/settings.json',
    cline: '.cline/data/settings/cline_mcp_settings.json',
  }

  const config = join(home, files[host])

  const installs = join(home, '.atlas', 'mcp-installs.json')

  return { ...fixture, config, installs, update: [...add, 'new.js'] }
}

test('records a Codex update that finished writing before the host timeout', () => {
  const { run, calls, root, config, installs, update } = installed('codex')
  const original = read(installs)
  const preload = join(root, 'mcp-timeout.ts')

  writeFileSync(
    preload,
    `
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    AbortSignal.timeout = (ms) => timeout(ms === 10_000 ? 3_000 : ms)
  `,
  )

  const timedOut = run(update, { ATLAS_TEST_MCP_AFTER_WRITE: 'hang' }, preload)
  expect(timedOut.code).toBe(1)
  expect(timedOut.err).toContain('Codex CLI timed out.')

  expect(timedOut.err).toContain(
    'The host wrote the config and is still running.',
  )

  expect(read(config)).toContain('new.js')
  expect(read(installs)).not.toBe(original)
  expect(run(['sync', '--check', ...userScope]).code).toBe(0)
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])
}, 15_000)

test.skipIf(process.platform === 'win32')(
  'records a Gemini update that finished writing before SIGINT',
  () => {
    const { run, calls, config, installs, update } = installed('gemini')
    const original = read(installs)

    const interrupted = run(update, { ATLAS_TEST_MCP_AFTER_WRITE: 'interrupt' })
    expect(interrupted.code).toBe(130)
    expect(json(config).mcpServers.tools.args).toEqual(['new.js'])
    expect(read(installs)).not.toBe(original)
    expect(run(['sync', '--check', ...userScope]).code).toBe(0)
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])
  },
)

test('drops the record when a failed host update wrote an unexpected value', () => {
  const { run, calls, config, installs, update } = installed('gemini')

  const failed = run(update, {
    ATLAS_TEST_MCP_AFTER_WRITE: 'fail',
    ATLAS_TEST_MCP_BAD_READBACK: '1',
  })

  expect(failed.code).toBe(1)
  expect(failed.err).toContain('Gemini CLI failed.')
  expect(json(config).mcpServers.tools.args).toEqual(['unexpected'])
  expect(json(installs).installs).toEqual([])
  expect(run(['sync', '--check', ...userScope]).err).toContain('Conflict.')
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])
})

test('keeps the old record when a failed host update leaves an unreadable config', () => {
  const { run, calls, installs, update } = installed('gemini')
  const original = read(installs)

  const failed = run(update, { ATLAS_TEST_MCP_AFTER_WRITE: 'corrupt' })

  expect(failed.code).toBe(1)
  expect(failed.err).toContain('Gemini CLI failed.')
  expect(failed.err).toContain('Atlas could not reconcile the install record.')
  expect(read(installs)).toBe(original)
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])
})

test.each(['fail', 'missing', 'corrupt'] as const)(
  'Cline reconciles a failed replacement with outcome %s',
  (outcome) => {
    const { run, calls, config, installs, update } = installed('cline')
    const original = read(installs)

    const failed = run(update, { ATLAS_TEST_MCP_AFTER_WRITE: outcome })

    expect(failed.code).toBe(1)
    expect(failed.err).toContain('Cline CLI failed.')
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])

    if (outcome === 'fail') {
      expect(json(config).mcpServers.tools.transport.args).toEqual(['new.js'])
      expect(read(installs)).not.toBe(original)
      expect(run(['sync', '--check', ...userScope]).code).toBe(0)
    } else if (outcome === 'missing') {
      expect(json(config).mcpServers).toEqual({})
      expect(json(installs).installs).toEqual([])
    } else {
      expect(failed.err).toContain(
        'Atlas could not reconcile the install record.',
      )

      expect(read(installs)).toBe(original)
    }
  },
)
