import { mkdirSync, renameSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { fixture, removeFixtures } from '../support/cli.ts'
import { put } from '../support/explain.ts'
import { mcpFixture } from '../support/mcp.ts'
import { proposalClient } from '../support/proposals.ts'

afterEach(removeFixtures)

const version = '2026-07-28'
const name = 'propose_rule'

const draft = {
  file: 'new.md',
  content: 'New rule.\n',
  reason: 'Add guidance.',
}

const read = (file: string) => Bun.file(file).text()

test('refuses invalid or unchanged drafts without writing a proposal', async () => {
  const { cwd, home } = mcpFixture()
  const pair = proposalClient({ cwd, home, version })

  const inputs = [
    [{ ...draft, file: '../outside.md' }, 'Input validation error'],
    [{ ...draft, file: 'a'.repeat(98) + '.md' }, 'Input validation error'],
    [{ ...draft, content: '' }, '[proposal-empty]'],
    [{ ...draft, content: ' \t\n' }, '[proposal-empty]'],
    [{ ...draft, content: '\0' }, 'Input validation error'],
    [{ ...draft, content: 'a'.repeat(32769) }, 'Input validation error'],
    [{ ...draft, reason: 'a'.repeat(501) }, 'Input validation error'],
    [{ ...draft, approve: true }, 'Input validation error'],
    [{ ...draft, path: 'app/nested' }, '[proposal-target]'],
    [{ ...draft, path: 'escape' }, '[mcp-path]'],
    [{ ...draft, path: 'app', scope: 'user' }, '[mcp-path]'],
    [
      { ...draft, file: 'project.md', content: 'Project rule.\n' },
      '[proposal-unchanged]',
    ],
  ] as const

  try {
    await pair.connect()

    for (const [arguments_, message] of inputs) {
      const result = await pair.client.callTool({ name, arguments: arguments_ })

      expect(result.isError).toBe(true)

      expect(result.content[0]).toMatchObject({
        text: expect.stringContaining(message),
      })
    }

    expect(await read(join(cwd, '.atlas/rules/project.md'))).toBe(
      'Project rule.\n',
    )

    expect(await read(join(home, '.atlas/rules/default.md'))).toBe(
      'Default home rule.\n',
    )

    expect(await Bun.file(join(cwd, '.atlas/.gitignore')).exists()).toBe(false)
    expect(await Bun.file(join(home, '.atlas/.gitignore')).exists()).toBe(false)
  } finally {
    await pair.close()
  }
})

test('refuses a linked rule directory, linked target and directory target', async () => {
  const { cwd, home } = mcpFixture()
  const rules = join(cwd, '.atlas', 'rules')
  const linkedRules = join(cwd, 'original-rules')

  symlinkSync(
    join(home, '.atlas', 'rules', 'default.md'),
    join(rules, 'link.md'),
    'file',
  )

  mkdirSync(join(rules, 'folder.md'))
  const pair = proposalClient({ cwd, home, version })

  try {
    await pair.connect()

    const linked = await pair.client.callTool({
      name,
      arguments: { ...draft, file: 'link.md' },
    })

    const folder = await pair.client.callTool({
      name,
      arguments: { ...draft, file: 'folder.md' },
    })

    renameSync(rules, linkedRules)
    symlinkSync(linkedRules, rules, 'junction')
    const parentLink = await pair.client.callTool({ name, arguments: draft })

    for (const rejected of [linked, folder, parentLink]) {
      expect(rejected.isError).toBe(true)

      expect(rejected.content[0]).toMatchObject({
        text: expect.stringContaining('[proposal-target]'),
      })
    }

    expect(await read(join(home, '.atlas/rules/default.md'))).toBe(
      'Default home rule.\n',
    )

    expect(await Bun.file(join(linkedRules, draft.file)).exists()).toBe(false)
    expect(await Bun.file(join(cwd, '.atlas/.gitignore')).exists()).toBe(false)
  } finally {
    await pair.close()
  }
})

test('refuses a project with a manifest and no .atlas directory', async () => {
  const cwd = fixture()
  const home = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}')
  const pair = proposalClient({ cwd, home, version })

  try {
    await pair.connect()
    const rejected = await pair.client.callTool({ name, arguments: draft })

    expect(rejected.isError).toBe(true)

    expect(rejected.content[0]).toMatchObject({
      text: expect.stringContaining('[missing-atlas]'),
    })

    expect(await Bun.file(join(cwd, '.atlas/rules', draft.file)).exists()).toBe(
      false,
    )

    expect(await Bun.file(join(cwd, '.atlas/.gitignore')).exists()).toBe(false)
  } finally {
    await pair.close()
  }
})

test('refuses a personal .atlas directory without a profile manifest', async () => {
  const { cwd } = mcpFixture()
  const home = fixture()
  put(home, '.atlas/rules/current.md', 'Existing personal rule.\n')
  const pair = proposalClient({ cwd, home, version })

  try {
    await pair.connect()

    const result = await pair.client.callTool({
      name,
      arguments: { ...draft, scope: 'user' },
    })

    expect(result.isError).toBe(true)

    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining('[proposal-target]'),
    })

    expect(await Bun.file(join(home, '.atlas/.gitignore')).exists()).toBe(false)

    expect(await read(join(home, '.atlas/rules/current.md'))).toBe(
      'Existing personal rule.\n',
    )
  } finally {
    await pair.close()
  }
})
