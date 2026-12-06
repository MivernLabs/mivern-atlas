import { existsSync, readFileSync, readlinkSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { removeFixtures } from '../../support/cli.ts'
import { put } from '../../support/explain.ts'
import { mcpFixture } from '../../support/mcp.ts'
import { proposalClient, proposalContent } from '../../support/proposals.ts'

afterEach(removeFixtures)

const folder = '.atlas/proposals'

const draft = {
  file: 'review.md',
  content: 'Review every change.\n',
  reason: 'Add guidance.',
}

const name = 'propose_rule'

const ids = {
  broken: '10000000-0000-4000-8000-000000000001',
  foreign: '10000000-0000-4000-8000-000000000002',
  linked: '10000000-0000-4000-8000-000000000003',
  newer: '10000000-0000-4000-8000-000000000004',
  older: '10000000-0000-4000-8000-000000000005',
}

function record(id: string, created: string, scope = 'project'): string {
  return JSON.stringify({
    schema: 1,
    id,
    scope,
    path: null,
    base: null,
    created,
    ...draft,
  })
}

test('lists valid records by age, reports each bad path, and declines corrupt and foreign records', async () => {
  const { cwd, home, invoke } = mcpFixture()
  const pair = proposalClient({ cwd, home, version: '2026-07-28' })
  put(cwd, 'CLAUDE.md', '@AGENTS.md\n')
  expect(invoke(cwd, ['sync']).code).toBe(0)

  put(cwd, `${folder}/${ids.broken}.json`, '{broken')

  put(
    cwd,
    `${folder}/${ids.foreign}.json`,
    record(ids.foreign, '2026-01-02T00:00:00Z', 'user'),
  )

  put(
    cwd,
    `${folder}/${ids.newer}.json`,
    record(ids.newer, '2026-01-03T00:00:00Z'),
  )

  put(
    cwd,
    `${folder}/${ids.older}.json`,
    record(ids.older, '2026-01-01T00:00:00Z'),
  )

  const outside = join(home, 'linked.json')
  put(home, 'linked.json', record(ids.linked, '2026-01-01T00:00:00Z'))
  const link = join(cwd, folder, `${ids.linked}.json`)
  symlinkSync(outside, link, 'file')
  const linkTarget = readlinkSync(link)

  try {
    await pair.connect()
    const list = invoke(cwd, ['rules', 'proposals', '--json'])
    expect(list.code).toBe(0)
    expect(list.stdout.trimEnd()).not.toContain('\n')

    expect(JSON.parse(list.stdout)).toMatchObject({
      proposals: [{ id: ids.older }, { id: ids.newer }],
    })

    const doctor = invoke(cwd, ['doctor', '--json'])
    expect(doctor.code).toBe(0)
    const diagnostics: unknown = JSON.parse(doctor.stdout)

    for (const bad of [ids.broken, ids.foreign, ids.linked]) {
      const file = `${folder}/${bad}.json`
      expect(list.stderr).toContain(file)

      expect(diagnostics).toContainEqual(
        expect.objectContaining({ level: 'warn', file, ok: true }),
      )
    }

    const actions = new Map(
      (diagnostics as { file: string; level: string }[])
        .filter(({ level }) => level === 'warn')
        .map((entry) => [entry.file, JSON.stringify(entry)]),
    )

    for (const bad of [ids.broken, ids.foreign])
      expect(actions.get(`${folder}/${bad}.json`)).toContain(
        `atlas rules decline ${bad}`,
      )

    expect(actions.get(`${folder}/${ids.linked}.json`)).toContain(
      'regular file with a single link',
    )

    const staged = await pair.client.callTool({
      name,
      arguments: { ...draft, file: 'other.md' },
    })

    expect(staged.structuredContent).toMatchObject({ status: 'pending' })
    expect(proposalContent(staged).id).not.toEqual(ids.older)

    for (const id of [ids.broken, ids.foreign]) {
      const declined = invoke(cwd, ['rules', 'decline', id, '--json'])
      expect(declined.code).toBe(0)

      expect(JSON.parse(declined.stdout)).toMatchObject({
        id,
        status: 'declined',
      })

      expect(existsSync(join(cwd, folder, `${id}.json`))).toBe(false)
    }

    for (const action of ['approve', 'decline']) {
      const rejected = invoke(cwd, ['rules', action, ids.linked])
      expect(rejected.code).toBe(1)
      expect(rejected.stderr).toContain('[proposal-record]')
      expect(rejected.stderr).toContain(`${folder}/${ids.linked}.json`)
    }

    expect(readlinkSync(link)).toBe(linkTarget)

    expect(readFileSync(outside, 'utf8')).toBe(
      record(ids.linked, '2026-01-01T00:00:00Z'),
    )
  } finally {
    await pair.close()
  }
})
