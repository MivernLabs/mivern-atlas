import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { geminiFolderTrustEnabled } from '../../src/mcp-management/gemini-trust.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const fileTrust = { GEMINI_CLI_TRUST_WORKSPACE: '' }
const trustHelp = 'check folder trust with /permissions'
const add = ['mcp', 'add', 'tools']

test('planning skips an untrusted Gemini default for add, sync, previews and doctor', () => {
  const { cwd, home, run, calls } = workspace()
  const file = join(home, '.gemini', 'trustedFolders.json')
  mkdirSync(dirname(file), { recursive: true })
  save(file, { [cwd]: 'DO_NOT_TRUST' })
  const original = read(file)

  const result = run([...add, '--', 'node'], fileTrust)
  expect(result.code).toBe(0)
  expect(result.out).toContain('MCP tools (claude)')
  expect(result.out).toContain(trustHelp)

  for (const command of [
    ['sync'],
    ['sync', '--check'],
    ['sync', '--diff'],
    ['doctor'],
  ]) {
    const report = run(command, fileTrust)
    expect(report.code).toBe(0)
    expect(report.out).toContain('default hosts in project scope')
    expect(report.out).toContain('gemini')
    expect(report.out).toContain(trustHelp)
    expect(report.out).not.toContain('Missing entry.')
  }

  expect(existsSync(join(cwd, '.gemini', 'settings.json'))).toBe(false)
  expect(read(file)).toBe(original)
  // Devin writes its entry through its CLI.
  expect(calls()).toHaveLength(1)
})

test('named Gemini writes require project trust and retain the runtime check', () => {
  const { cwd, home, run, calls, snapshot } = workspace()
  const file = join(home, '.gemini', 'trustedFolders.json')
  mkdirSync(dirname(file), { recursive: true })
  save(file, { [cwd]: 'DO_NOT_TRUST' })
  const original = snapshot()

  const command = [...add, '--host', 'gemini', '--', 'node']
  const planned = run(command, fileTrust)
  expect(planned.code).toBe(1)
  expect(planned.err).toContain('Gemini does not trust this project.')
  expect(snapshot()).toEqual(original)
  expect(calls()).toEqual([])

  save(file, { [cwd]: 'TRUST_FOLDER' })
  const raced = run(command, { ...fileTrust, ATLAS_TEST_MCP_UNTRUSTED: '1' })
  expect(raced.code).toBe(1)
  expect(raced.err).toContain('Gemini CLI refused to write project settings.')
  expect(raced.err).toContain(trustHelp)
  expect(json(file)).toEqual({ [cwd]: 'TRUST_FOLDER' })
  expect(calls()).toHaveLength(1)
})

test('Gemini planning follows folder, parent and closest denial rules', () => {
  const { cwd, root, home, run, calls } = workspace()
  const geminiHome = join(home, 'alternate')
  const rules = join(geminiHome, '.gemini', 'trustedFolders.json')
  const sibling = join(root, 'sibling')
  mkdirSync(sibling)
  mkdirSync(dirname(rules), { recursive: true })
  const patch = { ...fileTrust, GEMINI_CLI_HOME: geminiHome }
  const command = [...add, '--host', 'gemini', '--dry-run', '--', 'node']

  for (const state of [
    { [cwd]: 'TRUST_FOLDER' },
    { [root]: 'TRUST_FOLDER' },
    { [sibling]: 'TRUST_PARENT' },
  ]) {
    save(rules, state)
    const result = run(command, patch)
    expect(result.code).toBe(0)
    expect(result.out).toContain('would install it')
  }

  save(rules, { [root]: 'TRUST_FOLDER', [cwd]: 'DO_NOT_TRUST' })

  expect(run(command, patch).err).toContain(
    'Gemini does not trust this project.',
  )

  expect(calls()).toEqual([])
})

test('Gemini uses user settings, file overrides and explicit environment trust', () => {
  const { cwd, home, root, run, calls } = workspace()
  const settings = join(home, '.gemini', 'settings.json')
  mkdirSync(dirname(settings), { recursive: true })
  const projectSettings = join(cwd, '.gemini', 'settings.json')
  mkdirSync(dirname(projectSettings), { recursive: true })
  const disabled = { security: { folderTrust: { enabled: false } } }
  const command = [...add, '--host', 'gemini', '--dry-run', '--', 'node']

  save(projectSettings, disabled)
  expect(run(command, fileTrust).code).toBe(1)

  save(settings, disabled)
  expect(run(command, fileTrust).code).toBe(0)
  expect(run(command, { GEMINI_CLI_TRUST_WORKSPACE: 'false' }).code).toBe(1)
  expect(run(command, { GEMINI_RESTRICTED_MODE: 'true' }).code).toBe(1)

  save(settings, {})
  const rules = join(root, 'rules.json')
  save(rules, { [cwd]: 'TRUST_FOLDER' })
  const patch = { ...fileTrust, GEMINI_CLI_TRUSTED_FOLDERS_PATH: rules }
  expect(run(command, patch).code).toBe(0)

  writeFileSync(rules, 'malformed')
  const unknown = run([...add, '--dry-run', '--', 'node'], patch)
  expect(unknown.code).toBe(0)

  expect(unknown.out).toContain(
    'Atlas could not confirm Gemini trusts this project.',
  )

  expect(calls()).toEqual([])
})

test('Gemini keeps and interprets the highest folder trust value even if it is not a boolean', () => {
  const { home, run, calls } = workspace()
  const settings = join(home, '.gemini', 'settings.json')
  mkdirSync(dirname(settings), { recursive: true })

  const command = [...add, '--host', 'gemini', '--dry-run', '--', 'node']
  const patch = { ...fileTrust, TOOLS_TOKEN: '' }

  const values = [
    { enabled: 0, exit: 0 },
    { enabled: '', exit: 0 },
    { enabled: 'FaLsE', exit: 0 },
    { enabled: '$TOOLS_TOKEN', exit: 0 },
    { enabled: '${UNSET_TEST_SETTING:-false}', exit: 0 },
    { enabled: null, exit: 1 },
    { enabled: 1, exit: 1 },
    { enabled: ' false ', exit: 1 },
    { enabled: {}, exit: 1 },
  ]

  for (const { enabled, exit } of values) {
    save(settings, { security: { folderTrust: { enabled } } })
    const result = run(command, patch)
    expect(result.code).toBe(exit)
  }

  expect(calls()).toEqual([])
})

test('Gemini replaces lower trust settings when a higher layer sets a non-object parent', () => {
  const lower = { security: { folderTrust: { enabled: false } } }

  for (const higher of [
    { security: null },
    { security: 'invalid' },
    { security: { folderTrust: null } },
    { security: { folderTrust: 0 } },
  ]) {
    expect(geminiFolderTrustEnabled([higher, lower], {})).toBe(true)
  }

  const higher = { security: { folderTrust: {} } }
  expect(geminiFolderTrustEnabled([higher, lower], {})).toBe(false)
})

test.skipIf(process.platform !== 'win32')(
  'Gemini gives command-specific advice when Windows system settings prevent a trust check',
  () => {
    for (const variable of [
      'GEMINI_CLI_SYSTEM_SETTINGS_PATH',
      'GEMINI_CLI_SYSTEM_DEFAULTS_PATH',
    ]) {
      const { root, run, calls } = workspace()
      const settings = join(root, 'system-settings.json')
      save(settings, {})

      const patch = { ...fileTrust, [variable]: settings }
      const skipped = run([...add, '--dry-run', '--', 'node'], patch)
      expect(skipped.code).toBe(0)

      expect(skipped.out).toContain(
        'Atlas cannot verify Gemini system settings on Windows.',
      )

      expect(skipped.out).toContain(
        'Use --host gemini to let Gemini CLI decide.',
      )

      expect(skipped.out).not.toContain('/permissions')
      expect(calls()).toEqual([])

      const named = run([...add, '--host', 'gemini', '--', 'node'], patch)
      expect(named.code).toBe(0)
      expect(named.out).toContain('Installed.')
      expect(calls()).toHaveLength(1)

      expect(run([...add, '--', 'node']).code).toBe(0)

      for (const command of [
        ['mcp', 'remove', 'tools'],
        ['sync', '--check'],
      ]) {
        const removal = run(command, patch)
        expect(removal.code).toBe(0)
        expect(removal.out).toContain('Remove the entry in Gemini CLI.')
        expect(removal.out).not.toContain('--host gemini')
      }
    }
  },
)

test.each([
  ['planning', { GEMINI_CLI_TRUST_WORKSPACE: 'false' }],
  ['apply', { ATLAS_TEST_MCP_UNTRUSTED: '1' }],
] as const)(
  'Gemini remembers a default removal skipped for trust during %s',
  (_phase, patch) => {
    const { cwd, installs, manifest, run } = workspace()
    expect(run([...add, '--host', 'gemini', '--', 'node']).code).toBe(0)
    expect(run([...add, '--', 'node']).code).toBe(0)
    const settings = join(cwd, '.gemini', 'settings.json')

    expect(
      json(installs).installs.find(
        ({ host }: { host: string }) => host === 'gemini',
      ).defaultHost,
    ).toBeUndefined()

    const removed = run(['mcp', 'remove', 'tools'], patch)
    expect(removed.code).toBe(0)
    expect(removed.out).toContain(trustHelp)
    expect(json(manifest).mcp).toBeUndefined()
    expect(json(settings).mcpServers.tools.command).toBe('node')

    expect(json(installs).installs).toEqual([
      expect.objectContaining({ host: 'gemini', defaultHost: true }),
    ])

    const untrusted = { GEMINI_CLI_TRUST_WORKSPACE: 'false' }
    const synced = run(['sync'], untrusted)
    expect(synced.code).toBe(0)
    expect(synced.out).toContain(trustHelp)
    expect(run(['sync', '--check'], untrusted).code).toBe(0)

    expect(run(['sync']).code).toBe(0)
    expect(json(settings).mcpServers).toEqual({})
    expect(json(installs).installs).toEqual([])
  },
)

test('a failed Gemini deferred removal record leaves later host removals running', () => {
  const { cwd, home, config, installs, run } = workspace()
  expect(run([...add, '--host', 'gemini', '--', 'node']).code).toBe(0)
  expect(run([...add, '--', 'node']).code).toBe(0)

  const preload = join(home, 'fail-install-record-publish.ts')

  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { basename } from 'node:path'
    import { mock } from 'bun:test'
    const rename = fs.renameSync
    let fail = true
    mock.module('node:fs', () => ({ ...fs, renameSync(from, to) {
      if (fail && basename(to) === 'mcp-installs.json') {
        fail = false
        throw Object.assign(new Error('ENOSPC: install record write failed'), { code: 'ENOSPC' })
      }
      rename(from, to)
    } }))
  `,
  )

  const removed = run(
    ['mcp', 'remove', 'tools'],
    { ATLAS_TEST_MCP_UNTRUSTED: '1' },
    preload,
  )

  expect(removed.code).toBe(1)
  expect(removed.err).toContain('MCP tools (gemini)')

  expect(removed.err).toContain(
    'MCP change refused. ENOSPC: install record write failed',
  )

  expect(removed.out).toContain('MCP tools (claude)')
  expect(removed.out).toContain('Removed.')
  expect(json(config).mcpServers).toEqual({})

  expect(
    json(join(cwd, '.gemini', 'settings.json')).mcpServers.tools.command,
  ).toBe('node')

  expect(
    json(installs).installs.map(({ host }: { host: string }) => host),
  ).toEqual(['gemini'])

  expect(json(installs).installs[0].defaultHost).toBeUndefined()
})
