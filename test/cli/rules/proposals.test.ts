import { mkdirSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { removeFixtures } from '../../support/cli.ts'
import { put } from '../../support/explain.ts'
import { mcpFixture } from '../../support/mcp.ts'
import { proposalClient, proposalContent } from '../../support/proposals.ts'

afterEach(removeFixtures)

const version = '2026-07-28'
const name = 'propose_rule'

const draft = {
  file: 'new.md',
  content: '# Review\n\nCheck changes.\u200b\u202e\n',
  reason: 'Add a review rule.',
}

const proposals = '.atlas/proposals'
const rules = '.atlas/rules'

test('lists, previews and applies a project proposal and lists its ID in completion', async () => {
  const { cwd, home, env, invoke, json } = mcpFixture()
  const pair = proposalClient({ cwd, home, version })
  put(cwd, 'CLAUDE.md', '@AGENTS.md\n')
  expect(invoke(cwd, ['sync']).code).toBe(0)

  try {
    await pair.connect()

    const result = await pair.client.callTool({
      name,
      arguments: { ...draft, path: 'app' },
    })

    expect(result.structuredContent).toMatchObject({ status: 'pending' })
    const id = proposalContent(result).id
    const target = join(cwd, '.atlas/scopes/app', draft.file)
    const record = join(cwd, proposals, `${id}.json`)

    const list = invoke(cwd, ['rules', 'proposals'])
    expect(list.code).toBe(0)
    expect(list.stdout).toContain(id)
    expect(list.stdout).toContain('.atlas/scopes/app/new.md')
    expect(list.stdout).toContain(draft.reason)
    expect(list.stdout).toContain('ago')
    expect(list.stdout).toContain('+Check changes.\\u200b\\u202e')
    expect(list.stdout).not.toMatch(/[\u200b\u202e]/u)

    expect(json(cwd, ['rules', 'proposals'])).toMatchObject({
      schema: 1,
      proposals: [
        {
          id,
          file: '.atlas/scopes/app/new.md',
          diff: proposalContent(result).diff,
          reason: draft.reason,
          age: expect.any(Number),
          stale: false,
        },
      ],
    })

    for (const action of ['approve', 'decline']) {
      const complete = invoke(cwd, [
        '__complete',
        '--',
        'rules',
        action,
        id.slice(0, 4),
      ])

      expect(complete.code).toBe(0)
      expect(complete.stdout).toContain(id)
    }

    const doctor = invoke(cwd, ['doctor', '--json'])
    const diagnostics = JSON.parse(doctor.stdout) as { ok: boolean }[]
    expect(diagnostics.filter(({ ok }) => !ok)).toEqual([])
    expect(doctor.code).toBe(0)

    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        file: proposals,
        level: 'info',
        ok: true,
        action: 'Run atlas rules proposals.',
      }),
    )

    const preview = invoke(cwd, ['rules', 'approve', id, '--dry-run'])
    expect(preview.code).toBe(0)
    expect(preview.stdout.trimEnd()).toEndWith('Dry run. Atlas wrote no files.')
    expect(preview.stdout).toContain('+Check changes.\\u200b\\u202e')
    expect(existsSync(target)).toBe(false)

    expect(readFileSync(join(cwd, 'app/AGENTS.md'), 'utf8')).not.toContain(
      'Check changes.',
    )

    expect(existsSync(record)).toBe(true)

    expect(json(cwd, ['rules', 'approve', id, '--dry-run'])).toMatchObject({
      status: 'pending',
      dryRun: true,
      id,
      diff: proposalContent(result).diff,
    })

    env.PATH = join(home, 'missing-bin')

    put(
      cwd,
      'atlas.json',
      JSON.stringify({
        schema: 3,
        packs: { core: '1.1.0' },
        scopes: { app: { packs: {} } },
        mcp: { servers: { tools: { command: 'tools', hosts: ['claude'] } } },
      }),
    )

    expect(json(cwd, ['rules', 'approve', id])).toMatchObject({
      status: 'approved',
      synced: true,
      id,
      diff: proposalContent(result).diff,
    })

    expect(readFileSync(target, 'utf8')).toBe(draft.content)

    expect(readFileSync(join(cwd, 'app/AGENTS.md'), 'utf8')).toContain(
      draft.content.trimEnd(),
    )

    expect(existsSync(record)).toBe(false)
    expect(existsSync(join(cwd, '.mcp.json'))).toBe(false)

    expect(json(cwd, ['rules', 'proposals'])).toEqual({
      schema: 1,
      proposals: [],
    })
  } finally {
    await pair.close()
  }
})

test('rejects stale and unknown proposals, and can decline a stale proposal', async () => {
  const { cwd, home, invoke, json } = mcpFixture()
  const pair = proposalClient({ cwd, home, version })

  try {
    await pair.connect()

    const result = await pair.client.callTool({
      name,
      arguments: { ...draft, file: 'project.md' },
    })

    const id = proposalContent(result).id
    put(cwd, '.atlas/rules/project.md', 'Edited after staging.\n')

    for (const options of [[], ['--dry-run']]) {
      const attempt = invoke(cwd, ['rules', 'approve', id, ...options])
      expect(attempt.code).toBe(1)
      expect(attempt.stdout).toBe('')
      expect(attempt.stderr).toContain('[proposal-stale]')
      expect(attempt.stderr).toContain(`atlas rules decline ${id}`)
      expect(attempt.stderr).toContain('ask for a new proposal')
    }

    expect(json(cwd, ['rules', 'proposals'])).toMatchObject({
      proposals: [{ id, stale: true }],
    })

    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
      'Edited after staging.\n',
    )

    expect(readdirSync(join(cwd, proposals))).toEqual([`${id}.json`])

    expect(json(cwd, ['rules', 'decline', id])).toEqual({
      schema: 1,
      status: 'declined',
      id,
    })

    expect(readdirSync(join(cwd, proposals))).toEqual([])

    const unknown = invoke(cwd, ['rules', 'approve', id])
    expect(unknown.code).toBe(1)
    expect(unknown.stderr).toContain('[proposal-not-found]')
    expect(unknown.stderr).toContain('atlas rules proposals')
  } finally {
    await pair.close()
  }
})

test('lists and approves personal proposals in the selected home and finds their IDs', async () => {
  const { cwd, home, area, invoke, json } = mcpFixture()
  const override = join(area, 'personal space')

  put(
    override,
    '.atlas/atlas.json',
    '{"schema":2,"packs":{},"hosts":["codex"]}',
  )

  const pair = proposalClient({ cwd, home: override, version })

  try {
    await pair.connect()

    const result = await pair.client.callTool({
      name,
      arguments: { ...draft, scope: 'user' },
    })

    const id = proposalContent(result).id
    const flags = ['--scope', 'user', '--home', override]

    expect(result.structuredContent).toMatchObject({
      status: 'pending',
      file: '~/.atlas/rules/new.md',
      next: {
        approve: expect.stringContaining(
          `atlas rules approve ${id} --scope user --home `,
        ),
        decline: expect.stringContaining(
          `atlas rules decline ${id} --scope user --home `,
        ),
      },
    })

    expect(json(cwd, ['rules', 'proposals', '--scope', 'user'])).toEqual({
      schema: 1,
      proposals: [],
    })

    expect(json(cwd, ['rules', 'proposals', ...flags])).toMatchObject({
      proposals: [{ id }],
    })

    expect(
      invoke(cwd, ['__complete', '--', 'rules', 'approve', ...flags, ''])
        .stdout,
    ).toContain(id)

    expect(json(cwd, ['rules', 'approve', id, ...flags])).toMatchObject({
      status: 'approved',
    })

    expect(readFileSync(join(override, rules, draft.file), 'utf8')).toBe(
      draft.content,
    )

    expect(existsSync(join(home, rules, draft.file))).toBe(false)
  } finally {
    await pair.close()
  }
})

test('JSON records an applied rule when guidance sync fails', async () => {
  const { cwd, home, invoke } = mcpFixture()
  const pair = proposalClient({ cwd, home, version })

  try {
    await pair.connect()

    const staged = proposalContent(
      await pair.client.callTool({ name, arguments: draft }),
    )

    mkdirSync(join(cwd, 'AGENTS.md'))
    const result = invoke(cwd, ['rules', 'approve', staged.id, '--json'])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('AGENTS.md')

    expect(JSON.parse(result.stdout)).toMatchObject({
      schema: 1,
      status: 'approved',
      synced: false,
      id: staged.id,
      diff: staged.diff,
    })

    expect(readFileSync(join(cwd, rules, draft.file), 'utf8')).toBe(
      draft.content,
    )

    expect(readdirSync(join(cwd, proposals))).toEqual([])
  } finally {
    await pair.close()
  }
})
