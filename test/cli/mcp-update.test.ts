import {
  lstatSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const projectAdd = ['mcp', 'add', 'tools', '--host', 'claude', '--', 'node']
const userScope = ['--scope', 'user']

test('updates a project MCP entry even when the Claude CLI would reject the add', () => {
  const { run, calls, config } = workspace()
  expect(run([...projectAdd, 'old.js']).code).toBe(0)

  const updated = run([...projectAdd, 'new.js'], { ATLAS_TEST_MCP_STOP: 'add' })

  expect(json(config).mcpServers.tools?.args).toEqual(['new.js'])
  expect(read(config)).not.toContain('\r\n')
  expect(updated.code).toBe(0)
  expect(updated.out).toContain('Updated.')
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
  expect(run(['sync', '--check']).code).toBe(0)
})

test('preserves CRLF and changes only the effective project entry value', () => {
  const { run, calls, config } = workspace()
  expect(run([...projectAdd, 'old.js']).code).toBe(0)

  const old = JSON.stringify(json(config).mcpServers.tools)

  const prefix =
    '{\r\n "mcpServers":{"tools":{"command":"shadowed"}},\r\n' +
    ' "metadata": ["é 😀", {"tools": "escaped \\\" } ]"}],\r\n' +
    ' "mcp\\u0053ervers" : { "before":{"command":"node","args":["alpha.js"]},\r\n' +
    ' "tools": null, "\\u0074ools" : \t'

  const suffix =
    ',\r\n "after" : { "command" : "node", "args" : ["beta.js"] } }\r\n}\t \r\n'

  writeFileSync(config, prefix + old + suffix)

  const addWithEnv = [
    ...projectAdd.slice(0, -2),
    '--env',
    'TOOLS_TOKEN',
    '--',
    'node',
    'new.js',
  ]

  expect(run(addWithEnv).code).toBe(0)

  expect(read(config)).toBe(
    prefix +
      '{\r\n      "type": "stdio",\r\n      "command": "node",\r\n' +
      '      "args": [\r\n        "new.js"\r\n      ],\r\n' +
      '      "env": {\r\n        "TOOLS_TOKEN": "${TOOLS_TOKEN}"\r\n      }\r\n    }' +
      suffix,
  )

  expect(calls().map((argv) => argv[1])).toEqual(['add'])
  expect(run(['sync', '--check']).code).toBe(0)
})

test('refuses the replacement when unrelated bytes change after the snapshot', () => {
  const { run, calls, cwd, config, installs, root } = workspace()
  expect(run([...projectAdd, 'old.js']).code).toBe(0)
  const external = read(config) + '\t'
  const record = read(installs)
  const preload = join(root, 'edit-during-stage.ts')

  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const write = fs.writeFileSync
    mock.module('node:fs', () => ({ ...fs, writeFileSync(path, value, options) {
      if (typeof path === 'number' && Buffer.isBuffer(value) &&
          value.includes('"mcpServers"') && value.includes('"new.js"'))
        write(${JSON.stringify(config)}, ${JSON.stringify(external)})
      write(path, value, options)
    } }))
  `,
  )

  const refused = run([...projectAdd, 'new.js'], undefined, preload)
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('The entry changed during sync.')
  expect(read(config)).toBe(external)
  expect(read(installs)).toBe(record)

  expect(
    readdirSync(cwd).some((name) => name.startsWith('.atlas-write-')),
  ).toBe(false)

  expect(calls().map((argv) => argv[1])).toEqual(['add'])
  expect(run(['sync']).out).toContain('Updated.')
  expect(json(config).mcpServers.tools.args).toEqual(['new.js'])
})

test('keeps the old config and record when the project MCP rename fails', () => {
  const { run, calls, cwd, config, installs, root } = workspace()
  expect(run([...projectAdd, 'old.js']).code).toBe(0)
  const old = read(config)
  const record = read(installs)
  const preload = join(root, 'fail-mcp-rename.ts')

  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const { renameSync } = fs
    mock.module('node:fs', () => ({ ...fs, renameSync(from, to) {
      if (to === ${JSON.stringify(config)})
        throw Object.assign(new Error('ENOSPC: config rename failed'), { code: 'ENOSPC' })
      renameSync(from, to)
    } }))
  `,
  )

  const refused = run([...projectAdd, 'new.js'], undefined, preload)
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('config rename failed')
  expect(read(config)).toBe(old)
  expect(read(installs)).toBe(record)

  expect(
    readdirSync(cwd).some((name) => name.startsWith('.atlas-write-')),
  ).toBe(false)

  expect(calls().map((argv) => argv[1])).toEqual(['add'])
  expect(run(['sync']).out).toContain('Updated.')
  expect(json(config).mcpServers.tools.args).toEqual(['new.js'])
})

test('refuses a link at the project config path', () => {
  const { run, calls, config, installs, root } = workspace()
  expect(run([...projectAdd, 'old.js']).code).toBe(0)
  const original = read(config)
  const record = read(installs)
  const target = join(root, 'original-mcp.json')
  renameSync(config, target)
  symlinkSync(target, config, 'file')

  const refused = run([...projectAdd, 'new.js'])
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('Expected a standalone config file')
  expect(lstatSync(config).isSymbolicLink()).toBe(true)
  expect(read(target)).toBe(original)
  expect(read(installs)).toBe(record)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})

test.each([
  { host: 'codex', configPath: '.codex/config.toml' },
  { host: 'gemini', configPath: '.gemini/settings.json' },
])(
  '$host keeps the old entry and record if its update add fails',
  ({ host, configPath }) => {
    const { run, calls, home } = workspace()
    expect(run(['init', ...userScope]).code).toBe(0)
    const config = join(home, configPath)
    const installs = join(home, '.atlas', 'mcp-installs.json')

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
    const old = read(config)
    const record = read(installs)

    const failed = run([...add, 'new.js'], { ATLAS_TEST_MCP_STOP: 'add' })
    expect(failed.code).toBe(1)
    expect(failed.err).toContain('CLI failed.')
    expect(read(config)).toBe(old)
    expect(read(installs)).toBe(record)
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])

    expect(run(['sync', ...userScope]).out).toContain('Updated.')
    expect(read(config)).toContain('new.js')
    expect(read(installs)).not.toBe(record)
    expect(run(['sync', '--check', ...userScope]).code).toBe(0)
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'add', 'add'])
  },
)

test('keeps the old ownership record when Codex exits without updating the entry', () => {
  const { run, calls, home } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)
  const config = join(home, '.codex', 'config.toml')
  const installs = join(home, '.atlas', 'mcp-installs.json')

  const add = [
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    'codex',
    '--',
    'node',
  ]

  expect(run([...add, 'old.js']).code).toBe(0)
  const old = read(config)
  const record = read(installs)

  const failed = run([...add, 'new.js'], { ATLAS_TEST_MCP_NO_WRITE: 'add' })
  expect(failed.code).toBe(1)
  expect(failed.err).toContain('The host did not update the entry.')
  expect(read(config)).toBe(old)
  expect(read(installs)).toBe(record)
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])
  expect(run(['sync', ...userScope]).out).toContain('Updated.')
})

test.each([
  { host: 'claude', configPath: '.claude.json' },
  { host: 'copilot', configPath: '.copilot/mcp-config.json' },
])(
  '$host user scope still removes the entry before adding it',
  ({ host, configPath }) => {
    const { run, calls, home } = workspace()
    expect(run(['init', ...userScope]).code).toBe(0)
    const config = join(home, configPath)
    const installs = join(home, '.atlas', 'mcp-installs.json')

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
    const failed = run([...add, 'new.js'], { ATLAS_TEST_MCP_STOP: 'add' })
    expect(failed.code).toBe(1)
    expect(failed.err).toContain('CLI failed.')
    expect(json(config).mcpServers).toEqual({})
    expect(json(installs).installs).toEqual([])
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'remove', 'add'])

    expect(run(['sync', ...userScope]).out).toContain('Installed.')
    expect(json(config).mcpServers.tools.args).toEqual(['new.js'])
    expect(run(['sync', '--check', ...userScope]).code).toBe(0)

    expect(calls().map((argv) => argv[1])).toEqual([
      'add',
      'remove',
      'add',
      'add',
    ])
  },
)
