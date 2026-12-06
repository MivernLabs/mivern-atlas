import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const projectAdd = ['mcp', 'add', 'tools', '--host', 'gemini']

test('Gemini refuses to rewrite placeholders in another owned entry before any write', () => {
  const { cwd, installs, manifest, run, calls, snapshot } = workspace()
  const file = join(cwd, '.gemini', 'settings.json')
  const installed = [...projectAdd, '--', 'node']
  expect(run(installed).code).toBe(0)

  expect(
    run(['mcp', 'add', 'other', '--host', 'gemini', '--', 'node']).code,
  ).toBe(0)

  const host = json(file)

  host.mcpServers.other = {
    command: 'node',
    args: ['--token=$TOOLS_TOKEN', '${TOOLS_TOKEN}'],
    env: { SECRET: '${UNDOCUMENTED:-synthetic-default}' },
    headers: { AUTH: 'Bearer ${ arbitrary key }' },
  }

  save(file, host)
  expect(json(installs).installs).toHaveLength(2)
  const before = snapshot()
  const newCommand = [...projectAdd, '--', 'node', 'updated.js']

  for (const command of [
    newCommand,
    [...projectAdd, '--dry-run', '--', 'node', 'updated.js'],
    ['mcp', 'remove', 'tools'],
    ['mcp', 'remove', 'tools', '--dry-run'],
  ]) {
    const refused = run(command)
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('could expand environment references')

    expect(refused.err).toContain(
      '"other" (args[0], args[1], env.SECRET, headers.AUTH)',
    )

    expect(refused.err).not.toContain('test-secret-value')
    expect(snapshot()).toEqual(before)
  }

  const edited = json(manifest)
  edited.mcp.servers.tools.args = ['updated.js']
  save(manifest, edited)
  const pending = snapshot()

  for (const command of [['sync', '--check'], ['sync', '--diff'], ['doctor']]) {
    const report = run(command)
    expect(report.code).toBe(1)

    expect(report.out + report.err).toContain(
      '"other" (args[0], args[1], env.SECRET, headers.AUTH)',
    )

    expect(snapshot()).toEqual(pending)
  }

  expect(calls()).toHaveLength(2)
})

test('Gemini declines rewritten arguments and accepts canonical numbers and preserved strings', () => {
  const { cwd, run, calls, snapshot } = workspace()
  const before = snapshot()

  for (const arg of ['0x10', '1.50', '1e3', '-01', '-0', '1.', '.5', '1e-3']) {
    const result = run([...projectAdd, '--', 'node', arg])
    expect(result.code).toBe(1)
    expect(result.err).toContain('Gemini CLI would rewrite argument 1.')
  }

  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])

  const args = ['8080', '007', '+1', '-1', 'true', '1E3', '9007199254740992']

  const added = run([...projectAdd, '--', 'node', ...args], {
    ATLAS_TEST_MCP_GEMINI_NUMERIC: '1',
  })

  expect(added.code).toBe(0)

  expect(
    json(join(cwd, '.gemini', 'settings.json')).mcpServers.tools.args,
  ).toEqual([8080, ...args.slice(1)])

  expect(run(['sync', '--check']).code).toBe(0)
})

test('Gemini refuses reserved server names and executable names that start with a hyphen', () => {
  const { run, calls, snapshot } = workspace()
  const before = snapshot()

  for (const name of ['constructor', 'prototype']) {
    const result = run(['mcp', 'add', name, '--host', 'gemini', '--', 'node'])
    expect(result.code).toBe(1)

    expect(result.err).toContain(
      `Gemini CLI cannot save the server name "${name}".`,
    )
  }

  const reserved = run([
    'mcp',
    'add',
    '__proto__',
    '--host',
    'gemini',
    '--',
    'node',
  ])

  expect(reserved.code).toBe(2)
  const executable = run([...projectAdd, '--', '-server'])
  expect(executable.code).toBe(1)
  expect(executable.err).toContain('Use a path to the executable.')
  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

test('the default Gemini host skips trust refusals while another host installs', () => {
  const { cwd, run, calls } = workspace()
  const untrusted = { ATLAS_TEST_MCP_UNTRUSTED: '1' }
  const result = run(['mcp', 'add', 'tools', '--', 'node'], untrusted)
  expect(result.code).toBe(0)
  expect(result.err).toBe('')
  expect(result.out).toContain('MCP tools (claude)')
  expect(result.out).toContain('gemini')
  expect(result.out).toContain('check folder trust with /permissions')
  expect(result.out).not.toContain('Host failed.')
  expect(existsSync(join(cwd, '.gemini', 'settings.json'))).toBe(false)

  const sync = run(['sync'], untrusted)
  expect(sync.code).toBe(0)
  expect(sync.err).not.toContain('Host failed.')
  expect(sync.out).toContain('check folder trust with /permissions')

  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add', 'add'])
})

test('Gemini distinguishes home scope and file permissions from folder trust', () => {
  const { run } = workspace()

  const home = run([...projectAdd, '--', 'node'], {
    ATLAS_TEST_MCP_GEMINI_HOME: '1',
  })

  expect(home.code).toBe(1)
  expect(home.err).toContain('Use --scope user with Atlas.')
  expect(home.err).not.toContain('/permissions')

  const readOnly = run([...projectAdd, '--', 'node'], {
    ATLAS_TEST_MCP_GEMINI_READ_ONLY: '1',
  })

  expect(readOnly.code).toBe(1)
  expect(readOnly.err).toContain('Permission denied.')
  expect(readOnly.err).not.toContain('/permissions')
})

test('Gemini can inspect a matching unowned entry containing numbers', () => {
  const { cwd, run, calls } = workspace()
  const file = join(cwd, '.gemini', 'settings.json')
  mkdirSync(dirname(file), { recursive: true })
  save(file, { mcpServers: { tools: { command: 'node', args: [8080] } } })
  const result = run([...projectAdd, '--', 'node', '8080'])
  expect(result.code).toBe(0)
  expect(result.out).toContain('no local ownership record')
  expect(calls()).toEqual([])
})
