import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import {
  type CallToolResult,
  isInputRequiredResult,
  withInputRequired,
  type Client,
  type InputRequiredResult,
} from '@modelcontextprotocol/client'
import { specTypeSchemas } from '@modelcontextprotocol/server'
import { removeFixtures } from '../support/cli.ts'
import { mcpFixture } from '../support/mcp.ts'
import { proposalClient } from '../support/proposals.ts'

afterEach(() => {
  setSystemTime()
  removeFixtures()
})

const draft = {
  file: 'review.md',
  content: 'Review changes.\n',
  reason: 'Add review guidance.',
}

const capabilities = { elicitation: { form: {} } }
const version = '2026-07-28'
const wireResult = withInputRequired(specTypeSchemas.CallToolResult)
const yes = { action: 'accept', content: { approve: true } }

function round(
  client: Client,
  args: Record<string, unknown>,
  resume: {
    requestState?: string
    inputResponses?: Record<string, unknown>
  } = {},
): Promise<CallToolResult | InputRequiredResult> {
  return client.request(
    {
      method: 'tools/call',
      params: { name: 'propose_rule', arguments: args, ...resume },
    },
    wireResult,
    { allowInputRequired: true },
  )
}

async function state(client: Client): Promise<string> {
  const result = await round(client, draft)

  if (!isInputRequiredResult(result) || !result.requestState)
    throw new Error('Expected Atlas to request an approval round.')

  return result.requestState
}

test('rejects tampered, foreign and expired approval state before applying', async () => {
  const { cwd, home } = mcpFixture()
  const first = proposalClient({ cwd, home, version, capabilities })
  const other = proposalClient({ cwd, home, version, capabilities })
  setSystemTime(new Date('2026-01-01T00:00:00Z'))

  try {
    await first.connect()
    await other.connect()
    const requestState = await state(first.client)
    const signature = requestState.lastIndexOf('.') + 1
    const replacement = requestState[signature] === 'A' ? 'B' : 'A'

    const tampered =
      requestState.slice(0, signature) +
      replacement +
      requestState.slice(signature + 1)

    const inputResponses = { approve: yes }

    for (const [client, value] of [
      [first.client, tampered],
      [other.client, requestState],
    ] as const) {
      await expect(
        round(client, draft, { requestState: value, inputResponses }),
      ).rejects.toMatchObject({ code: -32602 })
    }

    setSystemTime(new Date('2026-01-01T00:10:01Z'))

    await expect(
      round(first.client, draft, { requestState, inputResponses }),
    ).rejects.toMatchObject({ code: -32602 })

    expect(existsSync(join(cwd, '.atlas/rules', draft.file))).toBe(false)
    expect(readdirSync(join(cwd, '.atlas/proposals'))).toHaveLength(1)
  } finally {
    await first.close()
    await other.close()
  }
})

test.each([true, false])(
  'rejects replay after an accepted decision of %j',
  async (approve) => {
    const { cwd, home } = mcpFixture()
    const pair = proposalClient({ cwd, home, version, capabilities })

    try {
      await pair.connect()
      const requestState = await state(pair.client)

      const inputResponses = {
        approve: { action: 'accept', content: { approve } },
      }

      const resolved = await round(pair.client, draft, {
        requestState,
        inputResponses,
      })

      expect(resolved).toMatchObject({
        structuredContent: { status: approve ? 'approved' : 'declined' },
      })

      const replay = await round(pair.client, draft, {
        requestState,
        inputResponses: { approve: yes },
      })

      expect(replay).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining('[proposal-not-found]') }],
      })

      expect(existsSync(join(cwd, '.atlas/rules', draft.file))).toBe(approve)
      expect(readdirSync(join(cwd, '.atlas/proposals'))).toEqual([])
    } finally {
      await pair.close()
    }
  },
)

test('refuses a changed target or content on resume, and treats malformed answers as pending', async () => {
  const { cwd, home } = mcpFixture()
  const pair = proposalClient({ cwd, home, version, capabilities })

  try {
    await pair.connect()
    const requestState = await state(pair.client)

    for (const change of [
      { scope: 'user' },
      { path: 'app' },
      { file: 'other.md' },
      { content: 'Different rule.\n' },
    ]) {
      const result = await round(
        pair.client,
        { ...draft, ...change },
        { requestState, inputResponses: { approve: yes } },
      )

      expect(result).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining('[proposal-record]') }],
      })
    }

    for (const content of [
      {},
      { approve: 'true' },
      { approve: true, extra: true },
    ]) {
      const result = await round(pair.client, draft, {
        requestState,
        inputResponses: { approve: { action: 'accept', content } },
      })

      expect(result).toMatchObject({ structuredContent: { status: 'pending' } })
    }

    expect(existsSync(join(cwd, '.atlas/rules', draft.file))).toBe(false)
    expect(readdirSync(join(cwd, '.atlas/proposals'))).toHaveLength(1)
  } finally {
    await pair.close()
  }
})

test('ignores a response supplied without approval state on the first call', async () => {
  const { cwd, home } = mcpFixture()
  const pair = proposalClient({ cwd, home, version, capabilities })

  try {
    await pair.connect()

    const result = await round(pair.client, draft, {
      inputResponses: { approve: yes },
    })

    expect(isInputRequiredResult(result)).toBe(true)
    expect(existsSync(join(cwd, '.atlas/rules', draft.file))).toBe(false)
    expect(readdirSync(join(cwd, '.atlas/proposals'))).toHaveLength(1)
  } finally {
    await pair.close()
  }
})
