import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { Client, type CallToolResult } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { version } from '../../package.json'
import { removeFixtures } from '../support/cli.ts'
import { mcpFixture } from '../support/mcp.ts'
import { put } from '../support/explain.ts'

afterEach(removeFixtures)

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

function expectToolError(result: CallToolResult, text: string): void {
  expect(result.isError).toBe(true)
  expect(result.content).toEqual([{ type: 'text', text }])
}

test('lists three read-only tools and propose_rule and returns the CLI JSON without writing', async () => {
  const {
    area,
    cwd,
    home,
    override,
    launch,
    command,
    args,
    env,
    invoke,
    json,
  } = mcpFixture()

  put(area, '.git', 'gitdir: worktree\n')
  put(area, 'AGENTS.md', 'Instructions above the launch project.\n')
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
      'propose_rule',
      'rules',
    ])

    const proposal = tools.find(({ name }) => name === 'propose_rule')

    expect(proposal?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    })

    expect(proposal?.inputSchema.required?.sort()).toEqual([
      'content',
      'file',
      'reason',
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

    expectOutput(
      await client.callTool({
        name: 'explain',
        arguments: { path: 'nested', hosts: ['codex'] },
      }),
      json(launch, ['explain', 'nested', '--host', 'codex']),
    )

    expect(
      (
        await client.callTool({
          name: 'explain',
          arguments: { hosts: [] },
        })
      ).isError,
    ).toBe(true)

    for (const scope of ['project', 'user']) {
      for (const path of [
        home,
        join(home, 'missing'),
        '../escape',
        '../escape/missing',
      ]) {
        expectToolError(
          await client.callTool({
            name: 'explain',
            arguments: { path, scope },
          }),
          '[explain-path] Use a path inside the launch project.',
        )
      }
    }

    for (const path of ['escape', 'escape/missing', 'dangling']) {
      expectToolError(
        await client.callTool({ name: 'rules', arguments: { path } }),
        '[mcp-path] Use a path inside the launch project.',
      )
    }

    expectToolError(
      await client.callTool({
        name: 'rules',
        arguments: { path: 'app', scope: 'user' },
      }),
      '[mcp-path] A rules path requires project scope.',
    )

    for (const [path, message] of [
      ['APP', 'Scope "APP" differs only in case from "app". Use "app".'],
      [
        'app/',
        'Invalid scope path "app/". Use a normalized project-relative directory outside .atlas, .agents, .claude, .git and node_modules.',
      ],
    ] as const) {
      expect(invoke(cwd, ['rules', '--path', path]).stderr).toContain(message)

      expectToolError(
        await client.callTool({ name: 'rules', arguments: { path } }),
        `[failed] ${message}`,
      )
    }

    expect(snapshot(area)).toEqual(before)

    put(cwd, '.atlas/rules/added.md', 'A rule written between calls.\n')
    expectOutput(await client.callTool({ name: 'rules' }), json(cwd, ['rules']))

    put(cwd, 'atlas.json', '{')

    expect(invoke(cwd, ['rules']).stderr).toContain(
      'atlas.json is not valid JSON.',
    )

    expectToolError(
      await client.callTool({ name: 'rules' }),
      '[failed] atlas.json is not valid JSON.',
    )
  } finally {
    await client.close()
  }

  expect(errors).toEqual([])
  expect(stderr).toBe('')
})

test.each([
  'default home outside a project',
  'override home from its subdirectory',
] as const)(
  'serves a legacy initialize client using the %s',
  async (location) => {
    const { area, override, command, args, env, json } = mcpFixture()
    const usesOverride = location === 'override home from its subdirectory'
    const cwd = usesOverride ? join(override, 'work') : area
    const homeOptions = usesOverride ? ['--home', override] : []

    const client = new Client(
      { name: 'atlas-test', version: '1.0.0' },
      { versionNegotiation: { mode: 'legacy' } },
    )

    const transport = new StdioClientTransport({
      command,
      args: [...args, 'mcp', 'serve', ...homeOptions],
      cwd,
      env,
    })

    try {
      await client.connect(transport)
      expect(client.getProtocolEra()).toBe('legacy')

      expect(client.getServerVersion()).toMatchObject({
        name: 'atlas',
        version,
      })

      expectOutput(
        await client.callTool({ name: 'rules', arguments: { scope: 'user' } }),
        json(cwd, ['rules', '--scope', 'user', ...homeOptions]),
      )

      for (const name of ['rules', 'explain']) {
        expectToolError(
          await client.callTool({ name }),
          '[explain-project] No Atlas project contains that path. Run atlas init in the project root.',
        )
      }
    } finally {
      await client.close()
    }
  },
)
