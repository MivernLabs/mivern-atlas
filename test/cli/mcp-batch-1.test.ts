import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { args, cases } from '../fixtures/mcp-batch-1.ts'
import { stripJsonComments } from '../../src/json/index.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

function scenario(spec: (typeof cases)[number]) {
  const fixture = workspace()
  const { cwd, home, run } = fixture
  const scope = ['--scope', spec.scope]
  const root = spec.scope === 'user' ? home : cwd
  const file = join(root, spec.file)
  const ledger = join(root, '.atlas', 'mcp-installs.json')

  const settings = {
    XDG_CONFIG_HOME: join(home, 'config'),
    CLINE_MCP_SETTINGS_PATH: file,
  }

  if (spec.scope === 'user')
    expect(run(['init', ...scope], settings).code).toBe(0)

  const add = ['mcp', 'add', 'tools', '--host', spec.host, ...scope]

  const addArgs = (serverArgs: readonly string[]) => [
    ...add,
    ...(spec.env ? ['--env', 'TOOLS_TOKEN'] : []),
    '--',
    'node',
    ...serverArgs,
  ]

  const remove = ['mcp', 'remove', 'tools', ...scope]

  const unrelated = {
    ...(spec.host === 'muse' && spec.scope === 'user' && { schema_version: 1 }),
    preference: ['keep', 'Ω'],
  }

  const wrap = (entries: Record<string, unknown>) => ({
    ...unrelated,
    ...spec.keys.reduceRight<Record<string, unknown>>(
      (value, key) => ({ [key]: value }),
      entries,
    ),
  })

  function seed(entries: Record<string, unknown>) {
    mkdirSync(dirname(file), { recursive: true })
    const text = JSON.stringify(wrap(entries), null, 2)

    writeFileSync(
      file,
      spec.comments
        ? text
            .replace(
              '"preference":',
              '// outside the server table\n  "preference":',
            )
            .replace('"sibling":', '/* keep this comment */ "sibling":') + '\n'
        : text + '\n',
    )
  }

  function config() {
    return JSON.parse(stripJsonComments(read(file)))
  }

  return {
    ...fixture,
    file,
    ledger,
    settings,
    add,
    addArgs,
    remove,
    seed,
    wrap,
    config,
  }
}

test.each(cases)(
  '$host $scope preserves unrelated configuration on add, replace and remove',
  (spec) => {
    const {
      run,
      calls,
      file,
      ledger,
      settings,
      addArgs,
      remove,
      seed,
      wrap,
      config,
    } = scenario(spec)

    seed({ sibling: spec.remote })
    const before = read(file)
    const applied = run(addArgs(args), settings)
    expect(applied.err).toBe('')
    expect(applied.code).toBe(0)
    expect(config()).toEqual(wrap({ sibling: spec.remote, tools: spec.entry }))

    if (spec.env) expect(read(file)).not.toContain('test-secret-value')

    const replacement = run(addArgs(['changed']), settings)
    expect(replacement.err).toBe('')
    expect(replacement.code).toBe(0)
    const installed = json(ledger).installs

    expect(installed).toEqual([
      expect.objectContaining({ host: spec.host, file, name: 'tools' }),
    ])

    expect(run(remove, settings).code).toBe(0)
    expect(config()).toEqual(wrap({ sibling: spec.remote }))

    if (spec.comments) expect(read(file)).toBe(before)
    if (!spec.cli) expect(calls()).toEqual([])
  },
)

test.each(cases)(
  '$host $scope leaves matching unowned and edited entries in place',
  (spec) => {
    const { run, file, ledger, settings, addArgs, remove, seed, config } =
      scenario(spec)

    seed({ sibling: spec.remote, tools: spec.entry })
    const unowned = read(file)
    expect(run(addArgs(args), settings).code).toBe(0)
    expect(existsSync(ledger)).toBe(false)
    expect(run(remove, settings).code).toBe(0)
    expect(read(file)).toBe(unowned)

    seed({ sibling: spec.remote })
    expect(run(addArgs(args), settings).code).toBe(0)
    const edited = { ...spec.entry, edited: true }
    seed({ sibling: spec.remote, tools: edited })
    const before = read(file)
    expect(run(addArgs(['replacement']), settings).code).toBe(1)
    expect(run(remove, settings).code).toBe(0)

    expect(config()).toEqual(
      expect.objectContaining({ preference: ['keep', 'Ω'] }),
    )

    expect(read(file)).toBe(before)
  },
)

test.each(cases.filter((spec) => !spec.env))(
  '$host $scope rejects environment references',
  (spec) => {
    const { run, add, settings, snapshot } = scenario(spec)
    const before = snapshot()
    const result = run([...add, '--env', 'TOOLS_TOKEN', '--', 'node'], settings)
    expect(result.code).toBe(1)

    expect(result.err).toContain(
      spec.host === 'amp' ? 'without environment references' : 'Omit --env',
    )

    expect(snapshot()).toEqual(before)
  },
)

test('Cline declines project scope and refuses to rewrite comments it cannot parse', () => {
  const { run, home, cwd, calls } = workspace()
  const file = join(home, 'custom.json')

  const content =
    '{\n  // Cline CLI requires strict JSON\n  "mcpServers": {}\n}\n'

  writeFileSync(file, content)
  const opts = { CLINE_MCP_SETTINGS_PATH: file }
  const add = ['mcp', 'add', 'tools', '--host', 'cline']
  const project = run([...add, '--', 'node'], opts)
  expect(project.code).toBe(2)
  expect(project.err).toContain('Cline CLI stores MCP servers in user scope.')
  expect(existsSync(join(cwd, '.cline', 'mcp.json'))).toBe(false)
  expect(run(['init', '--scope', 'user'], opts).code).toBe(0)
  expect(run([...add, '--scope', 'user', '--', 'node'], opts).code).toBe(1)
  expect(read(file)).toBe(content)
  expect(calls()).toEqual([])
})

test('OpenCode updates JSONC with a trailing comma and preserves either MCP layout in mixed files', () => {
  const { run, cwd } = workspace()
  const file = join(cwd, 'opencode.jsonc')

  writeFileSync(
    file,
    `{
  // preceding comment with a {
  "mcp": {
    "legacy": {"type": "local", "command": ["node", "legacy"]}, // inline sibling
    "servers": {
      "native": {"type": "local", "command": ["node", "native"]},
    },
  },
}
`,
  )

  const add = ['mcp', 'add', 'tools', '--host', 'opencode', '--', 'node']
  expect(run(add).code).toBe(0)
  expect(read(file)).toContain('"tools"')

  expect(read(file)).toContain(
    '"legacy": {"type": "local", "command": ["node", "legacy"]}, // inline sibling',
  )

  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)
  expect(read(file)).not.toContain('"tools"')

  expect(read(file)).toContain(
    '"native": {"type": "local", "command": ["node", "native"]},',
  )
})

test('Amp writes the existing JSONC settings and reports two candidates without changing either', () => {
  const { run, cwd } = workspace()
  const directory = join(cwd, '.amp')
  mkdirSync(directory)
  const file = join(directory, 'settings.jsonc')

  writeFileSync(
    file,
    `{ // keep
  "amp.mcpServers": {},
}
`,
  )

  const add = ['mcp', 'add', 'tools', '--host', 'amp', '--', 'node']
  expect(run(add).code).toBe(0)
  expect(read(file)).toContain('// keep')
  expect(read(file)).toContain('"tools"')
  const second = join(directory, 'settings.json')
  save(second, { 'amp.mcpServers': {} })
  const before = read(file)
  const refused = run(['mcp', 'remove', 'tools'])
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('Consolidate the scope')
  expect(read(file)).toBe(before)
  expect(json(second)).toEqual({ 'amp.mcpServers': {} })
})
