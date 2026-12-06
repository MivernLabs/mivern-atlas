import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, spyOn, test } from 'bun:test'
import { removeFixtures } from '../support/cli.ts'
import { put } from '../support/explain.ts'
import { mcpFixture } from '../support/mcp.ts'
import { proposalClient, proposalContent } from '../support/proposals.ts'

afterEach(removeFixtures)

const versions = ['2025-11-25', '2026-07-28'] as const
const rules = '.atlas/rules'
const proposals = '.atlas/proposals'
const name = 'propose_rule'

const arguments_ = {
  file: 'project.md',
  content: 'Proposed change.\n',
  reason: 'Update guidance.',
}

const capabilities = { elicitation: { form: {} } }
const accept = { action: 'accept', content: { approve: true } } as const

test('keeps a proposal pending after a legacy client error', async () => {
  const { cwd, home } = mcpFixture()

  const pair = proposalClient({
    cwd,
    home,
    version: versions[0],
    capabilities,
    answer() {
      throw new Error('Client could not show the form.')
    },
  })

  try {
    await pair.connect()
    const result = await pair.client.callTool({ name, arguments: arguments_ })
    expect(result.structuredContent).toMatchObject({ status: 'pending' })

    expect(readdirSync(join(cwd, proposals))).toEqual([
      `${proposalContent(result).id}.json`,
    ])

    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
      'Project rule.\n',
    )
  } finally {
    await pair.close()
  }
})

test('retains the record if a modern client errors before sending a second round', async () => {
  const { cwd, home } = mcpFixture()

  const pair = proposalClient({
    cwd,
    home,
    version: versions[1],
    capabilities,
    answer() {
      throw new Error('Client could not show the form.')
    },
  })

  try {
    await pair.connect()

    await expect(
      pair.client.callTool({ name, arguments: arguments_ }),
    ).rejects.toThrow()

    expect(readdirSync(join(cwd, proposals))).toHaveLength(1)

    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
      'Project rule.\n',
    )
  } finally {
    await pair.close()
  }
})

test('keeps a proposal pending on abort even if the client answers yes', async () => {
  const { cwd, home } = mcpFixture()
  const controller = new AbortController()

  const pair = proposalClient({
    cwd,
    home,
    version: versions[0],
    capabilities,
    signal: controller.signal,
    answer() {
      controller.abort()

      return accept
    },
  })

  try {
    await pair.connect()
    const result = await pair.client.callTool({ name, arguments: arguments_ })

    expect(result.structuredContent).toMatchObject({ status: 'pending' })

    expect(readdirSync(join(cwd, proposals))).toEqual([
      `${proposalContent(result).id}.json`,
    ])

    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
      'Project rule.\n',
    )
  } finally {
    await pair.close()
  }
})

test('rejects approval when a new target appears during elicitation', async () => {
  const { cwd, home } = mcpFixture()
  const file = 'new.md'
  const target = join(rules, file)

  const pair = proposalClient({
    cwd,
    home,
    version: versions[1],
    capabilities,
    answer() {
      expect(existsSync(join(cwd, target))).toBe(false)
      put(cwd, target, 'Owner change.\n')

      return accept
    },
  })

  try {
    await pair.connect()

    const result = await pair.client.callTool({
      name,
      arguments: { ...arguments_, file },
    })

    expect(result.isError).toBe(true)

    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining('[proposal-stale]'),
    })

    expect(readdirSync(join(cwd, proposals))).toHaveLength(1)
    expect(readFileSync(join(cwd, target), 'utf8')).toBe('Owner change.\n')
  } finally {
    await pair.close()
  }
})

for (const version of versions) {
  test(`${version} retains the record when the calling client aborts`, async () => {
    const { cwd, home } = mcpFixture()
    const controller = new AbortController()

    const pair = proposalClient({
      cwd,
      home,
      version,
      capabilities,
      answer() {
        controller.abort()

        return accept
      },
    })

    try {
      await pair.connect()

      await expect(
        pair.client.callTool(
          { name, arguments: arguments_ },
          { signal: controller.signal },
        ),
      ).rejects.toThrow()

      expect(readdirSync(join(cwd, proposals))).toHaveLength(1)

      expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
        'Project rule.\n',
      )
    } finally {
      await pair.close()
    }
  })
}

test('uses a ten-minute legacy answer timeout and keeps the proposal when it expires', async () => {
  const { cwd, home } = mcpFixture()
  const answer = Promise.withResolvers<typeof accept>()

  const pair = proposalClient({
    cwd,
    home,
    version: versions[0],
    capabilities,
    answer: () => answer.promise,
  })

  const schedule = globalThis.setTimeout

  const timer = spyOn(globalThis, 'setTimeout').mockImplementation(
    new Proxy(schedule, {
      apply(target, receiver, args) {
        const [callback, delay, ...rest] = args

        return Reflect.apply(target, receiver, [
          callback,
          delay === 600_000 ? 20 : delay,
          ...rest,
        ])
      },
    }),
  )

  try {
    await pair.connect()
    const result = await pair.client.callTool({ name, arguments: arguments_ })

    expect(timer.mock.calls.map(([, delay]) => delay)).toContain(600_000)
    expect(result.structuredContent).toMatchObject({ status: 'pending' })

    expect(readdirSync(join(cwd, proposals))).toEqual([
      `${proposalContent(result).id}.json`,
    ])

    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
      'Project rule.\n',
    )
  } finally {
    timer.mockRestore()
    answer.resolve(accept)
    await pair.close()
  }
})
