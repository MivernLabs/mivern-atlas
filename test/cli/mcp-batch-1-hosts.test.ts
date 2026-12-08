import {
  existsSync,
  lstatSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const user = ['--scope', 'user']

test.skipIf(process.platform === 'win32')(
  'Factory follows a file symlink inside the user home',
  () => {
    const { run, home } = workspace()
    expect(run(['init', ...user]).code).toBe(0)
    const requested = join(home, '.factory', 'mcp.json')
    const file = join(home, 'linked.json')
    mkdirSync(dirname(requested), { recursive: true })
    save(file, { mcpServers: {} })
    symlinkSync(file, requested)

    expect(
      run(['mcp', 'add', 'tools', ...user, '--host', 'factory', '--', 'node'])
        .code,
    ).toBe(0)

    expect(json(file).mcpServers.tools.command).toBe('node')
    expect(lstatSync(requested).isSymbolicLink()).toBe(true)
    expect(run(['mcp', 'remove', 'tools', ...user]).code).toBe(0)
    expect(json(file).mcpServers).toEqual({})
    expect(lstatSync(requested).isSymbolicLink()).toBe(true)
  },
)

test('OpenCode uses V1 in a new file and uses V2 when a timeout marks it', () => {
  const { run, cwd } = workspace()
  const file = join(cwd, 'opencode.jsonc')
  const add = ['mcp', 'add', 'tools', '--host', 'opencode', '--', 'node']
  expect(run(add).code).toBe(0)
  expect(json(file).mcp.tools).toEqual({ type: 'local', command: ['node'] })
  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)
  save(file, { mcp: { timeout: { startup: 5000 } } })
  expect(run(add).code).toBe(0)

  expect(json(file).mcp).toEqual({
    timeout: { startup: 5000 },
    servers: { tools: { type: 'local', command: ['node'] } },
  })
})

test('OpenCode refuses to write into a legacy server named servers even with a native timeout', () => {
  const { run, cwd, snapshot } = workspace()
  const file = join(cwd, 'opencode.jsonc')

  save(file, {
    mcp: { timeout: 5000, servers: { type: 'local', command: ['node'] } },
  })

  const before = snapshot()

  const result = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'opencode',
    '--',
    'node',
  ])

  expect(result.code).toBe(1)
  expect(result.err).toContain('legacy MCP server named "servers"')
  expect(result.err).toContain(portablePath(file))
  expect(snapshot()).toEqual(before)
})

test('OpenCode can add a server named servers inside the nested table', () => {
  const { run, cwd, snapshot } = workspace()
  const file = join(cwd, 'opencode.json')
  const add = ['mcp', 'add', 'servers', '--host', 'opencode', '--', 'node']
  const before = snapshot()

  expect(run(add).code).toBe(1)
  expect(snapshot()).toEqual(before)

  save(file, { mcp: { servers: {} } })
  expect(run(add).code).toBe(0)

  expect(json(file).mcp.servers.servers).toEqual({
    type: 'local',
    command: ['node'],
  })
})

test('OpenCode reports dual-table names before inspection and retirement can claim either entry', () => {
  const { run, cwd, installs, manifest } = workspace()
  const file = join(cwd, 'opencode.jsonc')
  const add = ['mcp', 'add', 'tools', '--host', 'opencode', '--', 'node']
  expect(run(add).code).toBe(0)
  const entry = json(file).mcp.tools

  save(file, {
    mcp: {
      tools: { ...entry, command: ['user-edit'] },
      servers: { tools: entry },
    },
  })

  const before = read(file)
  const ledger = read(installs)

  for (const args of [
    add,
    ['sync', '--check'],
    ['doctor'],
    ['mcp', 'remove', 'tools'],
  ]) {
    const result = run(args)
    expect(result.code).toBe(1)
    expect(result.out + result.err).toContain('appears in both MCP tables')
    expect(read(file)).toBe(before)
    expect(read(installs)).toBe(ledger)
  }

  expect(json(manifest).mcp.servers.tools).toBeDefined()
})

test('OpenCode refuses competing config files and ignores relative XDG paths', () => {
  const { run, cwd, home } = workspace()
  for (const name of ['opencode.json', 'opencode.jsonc'])
    save(join(cwd, name), {})
  const command = ['mcp', 'add', 'tools', '--host', 'opencode']
  const project = run([...command, '--', 'node'])
  expect(project.code).toBe(1)
  expect(project.err).toContain('multiple MCP configuration candidates')
  expect(run(['init', ...user]).code).toBe(0)

  expect(
    run([...command, ...user, '--', 'node'], {
      XDG_CONFIG_HOME: 'relative-xdg',
    }).code,
  ).toBe(0)

  expect(existsSync(join(home, '.config', 'opencode', 'opencode.jsonc'))).toBe(
    true,
  )

  expect(existsSync(join(home, 'relative-xdg'))).toBe(false)
})

test('Muse migrates a legacy MCP table on add and refuses two table spellings', () => {
  const { run, home, calls } = workspace()
  const file = join(home, '.config', 'muse', 'settings.json')
  mkdirSync(dirname(file), { recursive: true })
  const manual = { command: 'node', args: ['manual.js'] }
  save(file, { schema_version: 1, mcp_servers: { manual } })
  expect(run(['init', ...user]).code).toBe(0)

  const add = [
    'mcp',
    'add',
    'tools',
    ...user,
    '--host',
    'muse',
    '--env',
    'TOOLS_TOKEN',
    '--',
    'node',
  ]

  expect(run(add).code).toBe(0)

  expect(json(file)).toEqual({
    schema_version: 1,
    mcpServers: {
      manual,
      tools: { command: 'node', env: { TOOLS_TOKEN: '${TOOLS_TOKEN}' } },
    },
  })

  // Reproduce the fields Muse keeps on a separate settings save.
  save(file, {
    schema_version: 1,
    skills: { activation: {} },
    mcpServers: json(file).mcpServers,
  })

  expect(run(['sync', ...user, '--check']).code).toBe(0)
  expect(run([...add, 'changed.js']).code).toBe(0)
  expect(run(['mcp', 'remove', 'tools', ...user]).code).toBe(0)
  expect(calls().map((argv) => argv[1])).toEqual(['add-json', 'remove'])

  save(file, { schema_version: 1, mcp_servers: { manual }, mcpServers: {} })
  const before = read(file)
  const conflict = run(add)
  expect(conflict.code).toBe(1)
  expect(conflict.err).toContain('both mcpServers and mcp_servers')
  expect(read(file)).toBe(before)
})

test.each([
  {
    host: 'muse',
    contents:
      '{"schema_version":1,"extra":[{},{"x":{"deep":1,"d\\u0065ep":2}}],"mcpServers":{}}',
    key: '$.extra[1].x.deep',
  },
  {
    host: 'cline',
    contents: '{"pref":1,"pref":2,"mcpServers":{}}',
    key: '$.pref',
  },
  {
    host: 'cline',
    contents:
      '{"mcpServers":{"neighbor":{"transport":{"type":"stdio","command":"node","env":{"DUP":1,"DUP":2}}}}}',
    key: '$.mcpServers.neighbor.transport.env.DUP',
  },
])(
  '$host refuses duplicate key $key before a CLI rewrite',
  ({ host, contents, key }) => {
    const { run, home, calls } = workspace()

    const file =
      host === 'muse'
        ? join(home, '.config', 'muse', 'settings.json')
        : join(home, 'cline-mcp.json')

    mkdirSync(dirname(file), { recursive: true })
    const before = contents + '\n'
    writeFileSync(file, before)
    const env = { CLINE_MCP_SETTINGS_PATH: file }
    expect(run(['init', ...user], env).code).toBe(0)

    const result = run(
      ['mcp', 'add', 'tools', ...user, '--host', host, '--', 'node'],
      env,
    )

    expect(result.code).toBe(1)
    expect(result.err).toContain(`duplicate key "${key}"`)
    expect(result.err).not.toContain(portablePath(file))
    expect(read(file)).toBe(before)
    expect(calls()).toEqual([])
  },
)

test('Muse adds, replaces and removes beside a sibling created by its CLI', () => {
  const { run, home, calls } = workspace()
  expect(run(['init', ...user]).code).toBe(0)
  const add = ['mcp', 'add', 'tools', ...user, '--host', 'muse', '--', 'node']
  const file = join(home, '.config', 'muse', 'settings.json')

  const neighbor = {
    type: 'stdio',
    command: 'node',
    args: ['a.js'],
    cwd: '.',
    required: true,
    startup_timeout_sec: 17,
    tool_timeout_sec: 21,
    future_field: 'keep',
  }

  mkdirSync(dirname(file), { recursive: true })
  save(file, { schema_version: 1, mcpServers: { neighbor } })

  expect(run([...add, 'first.js']).code).toBe(0)
  expect(json(file).mcpServers.neighbor).toEqual(neighbor)
  expect(run([...add, 'next.js']).code).toBe(0)
  expect(json(file).mcpServers.neighbor).toEqual(neighbor)
  expect(calls().map((argv) => argv[1])).toEqual(['add-json'])
  expect(run(['mcp', 'remove', 'tools', ...user]).code).toBe(0)
  expect(json(file).mcpServers).toEqual({ neighbor })
  expect(calls().map((argv) => argv[1])).toEqual(['add-json', 'remove'])
})
