import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, readlinkSync, symlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { Client, type CallToolResult } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { version } from '../../package.json'
import { cli, fixture, removeFixtures } from '../support/cli.ts'
import { childEnvironment } from '../support/child-environment.ts'
import { put } from '../support/explain.ts'

afterEach(removeFixtures)

function setup() {
  const area = fixture()
  const cwd = join(area, 'project')
  const home = join(area, 'home')
  const override = join(area, 'override')
  const launch = join(cwd, 'app')
  const preload = join(area, 'forbid-network.ts')

  put(
    area,
    'forbid-network.ts',
    'globalThis.fetch = () => { throw new Error("Unexpected fetch") }\n',
  )

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: { core: '1.1.0' },
      scopes: { app: { packs: {} } },
    }),
  )

  put(cwd, '.atlas/rules/project.md', 'Project rule.\n')
  put(cwd, '.atlas/scopes/app/scope.md', 'Scoped rule.\n')
  put(cwd, 'app/index.ts', 'export {}\n')
  put(cwd, 'app/nested/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(home, '.atlas/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(override, '.atlas/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(home, '.atlas/rules/default.md', 'Default home rule.\n')
  put(override, '.atlas/rules/override.md', 'Override home rule.\n')
  symlinkSync(home, join(cwd, 'escape'), 'junction')

  const env = Object.fromEntries(
    Object.entries(
      childEnvironment({
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: '',
        COPILOT_HOME: '',
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
        NO_COLOR: '1',
        FORCE_COLOR: undefined,
      }),
    ).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value] as const],
    ),
  )

  const command = process.execPath
  const args = ['--preload', preload, cli]

  function json(directory: string, operands: string[], code = 0): unknown {
    const result = Bun.spawnSync([command, ...args, ...operands, '--json'], {
      cwd: directory,
      env,
    })

    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(code)

    return JSON.parse(result.stdout.toString())
  }

  return { area, cwd, home, override, launch, command, args, env, json }
}

function snapshot(directory: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(directory, { recursive: true, withFileTypes: true }).map(
      (entry) => {
        const path = join(entry.parentPath, entry.name)
        let contents = 'directory'

        if (entry.isSymbolicLink()) contents = `link:${readlinkSync(path)}`
        if (entry.isFile())
          contents = createHash('sha256')
            .update(readFileSync(path))
            .digest('hex')

        return [relative(directory, path), contents]
      },
    ),
  )
}

function expectOutput(result: CallToolResult, expected: unknown): void {
  expect(result.isError).not.toBe(true)
  expect(result.structuredContent).toEqual(expected)

  expect(result.content).toEqual([
    { type: 'text', text: JSON.stringify(result.structuredContent) },
  ])
}

test('lists three read-only tools and returns the CLI JSON without changing the fixture', async () => {
  const { area, cwd, home, override, launch, command, args, env, json } =
    setup()

  const before = snapshot(area)

  const client = new Client(
    { name: 'atlas-test', version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  )

  const transport = new StdioClientTransport({
    command,
    args: [...args, 'mcp', 'serve', '--home', override],
    cwd: launch,
    env,
    stderr: 'pipe',
  })

  const errors: Error[] = []
  let stderr = ''
  client.onerror = (error) => errors.push(error)

  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
  })

  try {
    await client.connect(transport)
    expect(client.getProtocolEra()).toBe('modern')
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28')
    expect(client.getServerVersion()).toMatchObject({ name: 'atlas', version })

    const { tools } = await client.listTools()

    const inputs = new Map([
      ['doctor', ['scope']],
      ['explain', ['hosts', 'path', 'scope']],
      ['rules', ['path', 'scope']],
    ])

    expect(tools.map(({ name }) => name).sort()).toEqual([
      'doctor',
      'explain',
      'rules',
    ])

    for (const [name, properties] of inputs) {
      const tool = tools.find((item) => item.name === name)

      expect(tool?.annotations).toMatchObject({
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      })

      expect(Object.keys(tool?.inputSchema.properties ?? {}).sort()).toEqual(
        properties,
      )

      expect(tool?.outputSchema).toMatchObject({
        type: 'object',
        properties: { schema: { const: 1 } },
        required: expect.arrayContaining(['schema']),
      })

      expect(tool?.outputSchema?.additionalProperties).not.toBe(false)
    }

    expectOutput(
      await client.callTool({
        name: 'explain',
        arguments: { path: 'index.ts', hosts: ['codex'] },
      }),
      json(launch, ['explain', 'index.ts', '--host', 'codex']),
    )

    expectOutput(
      await client.callTool({ name: 'rules', arguments: { path: 'app' } }),
      json(cwd, ['rules', '--path', 'app']),
    )

    expectOutput(await client.callTool({ name: 'rules' }), json(cwd, ['rules']))

    expectOutput(await client.callTool({ name: 'doctor' }), {
      schema: 1,
      diagnostics: json(cwd, ['doctor'], 1),
    })

    for (const name of ['explain', 'rules', 'doctor']) {
      const output = json(
        name === 'explain' ? launch : cwd,
        [name, '--scope', 'user', '--home', override],
        name === 'doctor' ? 1 : 0,
      )

      expectOutput(
        await client.callTool({ name, arguments: { scope: 'user' } }),
        name === 'doctor' ? { schema: 1, diagnostics: output } : output,
      )
    }

    const nested = await client.callTool({
      name: 'explain',
      arguments: { path: 'nested', hosts: [] },
    })

    expect(nested.structuredContent).toMatchObject({ folder: 'app' })

    for (const arguments_ of [
      { path: home },
      { path: home, scope: 'user' },
      { path: '../escape' },
    ]) {
      const result = await client.callTool({
        name: 'explain',
        arguments: arguments_,
      })

      expect(result.isError).toBe(true)

      expect(result.content).toEqual([
        {
          type: 'text',
          text: '[explain-path] Use a path inside the launch project.',
        },
      ])
    }

    const escapedRules = await client.callTool({
      name: 'rules',
      arguments: { path: 'escape' },
    })

    expect(escapedRules.isError).toBe(true)

    expect(escapedRules.content).toEqual([
      {
        type: 'text',
        text: '[mcp-path] Use a path inside the launch project.',
      },
    ])

    expect(snapshot(area)).toEqual(before)

    put(cwd, '.atlas/rules/added.md', 'A rule written between calls.\n')
    expectOutput(await client.callTool({ name: 'rules' }), json(cwd, ['rules']))
    expect(stderr).toBe('')

    put(cwd, 'atlas.json', '{')
    const failed = await client.callTool({ name: 'rules' })
    expect(failed.isError).toBe(true)

    expect(failed.content).toEqual([
      { type: 'text', text: 'Atlas could not complete this request.' },
    ])
  } finally {
    await client.close()
  }

  expect(errors).toEqual([])
  expect(stderr).toContain('atlas.json')
})

test('serves a legacy initialize client and reads the default home', async () => {
  const { area, command, args, env, json } = setup()

  const client = new Client(
    { name: 'atlas-test', version: '1.0.0' },
    { versionNegotiation: { mode: 'legacy' } },
  )

  const transport = new StdioClientTransport({
    command,
    args: [...args, 'mcp', 'serve'],
    cwd: area,
    env,
  })

  try {
    await client.connect(transport)
    expect(client.getProtocolEra()).toBe('legacy')
    expect(client.getServerVersion()).toMatchObject({ name: 'atlas', version })

    expectOutput(
      await client.callTool({ name: 'rules', arguments: { scope: 'user' } }),
      json(area, ['rules', '--scope', 'user']),
    )

    const project = await client.callTool({ name: 'rules' })
    expect(project.isError).toBe(true)

    expect(project.content).toEqual([
      {
        type: 'text',
        text: '[explain-project] No Atlas project contains that path. Run atlas init in the project root.',
      },
    ])
  } finally {
    await client.close()
  }
})
