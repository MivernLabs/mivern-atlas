import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import {
  type ElicitRequestParams,
  type ElicitResult,
} from '@modelcontextprotocol/server'
import { mcpFixture } from '../support/mcp.ts'
import { removeFixtures } from '../support/cli.ts'
import { proposalClient, proposalContent } from '../support/proposals.ts'

afterEach(removeFixtures)

const versions = ['2025-11-25', '2026-07-28'] as const
const rules = '.atlas/rules'
const proposals = '.atlas/proposals'
const name = 'propose_rule'

const arguments_ = {
  file: 'project.md',
  content: '# New rule\n\nVerify changes.\u200b\u202e\n',
  reason: 'Show the intent.\u202e',
}

const capabilities = { elicitation: { form: {} } }
const accept = { action: 'accept', content: { approve: true } } as const

for (const version of versions) {
  test(`${version} presents the form without the lock and approves an existing rule`, async () => {
    const fixture = mcpFixture()
    const { cwd, home, invoke } = fixture
    const other = proposalClient({ cwd, home, version })

    const pair = proposalClient({
      cwd,
      home,
      version,
      capabilities,
      answer(params) {
        expectForm(params)

        expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
          'Project rule.\n',
        )

        const result = invoke(cwd, ['rules', 'approve', otherId, '--json'])
        expect(result.code).toBe(0)
        expect(JSON.parse(result.stdout)).toMatchObject({ status: 'approved' })

        return accept
      },
    })

    let otherId = ''

    try {
      await other.connect()

      const result = await other.client.callTool({
        name,
        arguments: {
          ...arguments_,
          file: 'other.md',
          content: 'A separate rule.\n',
        },
      })

      otherId = proposalContent(result).id
      await pair.connect()
      expect(pair.client.getNegotiatedProtocolVersion()).toBe(version)

      const approved = await pair.client.callTool({
        name,
        arguments: arguments_,
      })

      expect(approved.structuredContent).toMatchObject({
        schema: 1,
        status: 'approved',
        file: '.atlas/rules/project.md',
        message: 'Run atlas sync to render the rule.',
      })

      expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
        arguments_.content,
      )

      expect(readdirSync(join(cwd, proposals))).toEqual([])

      expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).not.toContain(
        'Verify changes.',
      )
    } finally {
      await pair.close()
      await other.close()
    }
  })

  test(`${version} recognizes bare elicitation and preserves pending proposals on cancel`, async () => {
    const { cwd, home } = mcpFixture()
    let asked = false

    const pair = proposalClient({
      cwd,
      home,
      version,
      capabilities: { elicitation: {} },
      answer() {
        asked = true

        return { action: 'cancel' }
      },
    })

    try {
      await pair.connect()
      const result = await pair.client.callTool({ name, arguments: arguments_ })
      const pending = proposalContent(result)

      expect(asked).toBe(true)
      expect(pending).toMatchObject({ status: 'pending' })

      expect(pending.message).toBe(
        `Ask the owner to review the proposal with atlas rules approve ${pending.id} --dry-run and run atlas rules approve ${pending.id} if they approve it.`,
      )

      expect(pending.next).toEqual({
        approve: `atlas rules approve ${pending.id}`,
        decline: `atlas rules decline ${pending.id}`,
      })

      expect(readdirSync(join(cwd, proposals))).toEqual([`${pending.id}.json`])

      expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
        'Project rule.\n',
      )
    } finally {
      await pair.close()
    }
  })
}

test.each<ElicitResult>([
  { action: 'decline' },
  { action: 'accept', content: { approve: false } },
])('handles the host decision %j', async (response) => {
  const { cwd, home } = mcpFixture()

  const pair = proposalClient({
    cwd,
    home,
    version: versions[1],
    capabilities,
    answer: () => response,
  })

  try {
    await pair.connect()
    const result = await pair.client.callTool({ name, arguments: arguments_ })

    if (response.action === 'decline') {
      const pending = proposalContent(result)

      expect(pending).toMatchObject({
        status: 'pending',
        message: expect.stringContaining('The host declined the form'),
        next: {
          approve: `atlas rules approve ${pending.id}`,
          decline: `atlas rules decline ${pending.id}`,
        },
      })

      expect(readdirSync(join(cwd, proposals))).toEqual([`${pending.id}.json`])
    } else {
      expect(result.structuredContent).toMatchObject({ status: 'declined' })
      expect(readdirSync(join(cwd, proposals))).toEqual([])
    }

    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
      'Project rule.\n',
    )
  } finally {
    await pair.close()
  }
})

test('retains the same pending proposal when the client lacks form support', async () => {
  const { cwd, home } = mcpFixture()

  const pair = proposalClient({
    cwd,
    home,
    version: versions[1],
    capabilities: { elicitation: { url: {} } },
  })

  try {
    await pair.connect()
    const first = await pair.client.callTool({ name, arguments: arguments_ })

    const second = await pair.client.callTool({
      name,
      arguments: { ...arguments_, reason: 'Retry' },
    })

    expect(first.structuredContent).toMatchObject({ status: 'pending' })
    expect(second.structuredContent).toEqual(first.structuredContent)

    expect(readdirSync(join(cwd, proposals))).toEqual([
      `${proposalContent(first).id}.json`,
    ])

    expect(readFileSync(join(cwd, '.atlas/.gitignore'), 'utf8')).toContain(
      '/proposals/\n',
    )

    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(
      'Project rule.\n',
    )
  } finally {
    await pair.close()
  }
})

test('checks the proposal length after adding a final newline', async () => {
  const { cwd, home, invoke } = mcpFixture()
  const pair = proposalClient({ cwd, home, version: versions[1] })
  const maximum = 'a'.repeat(32_768)

  try {
    await pair.connect()

    const tooLong = await pair.client.callTool({
      name,
      arguments: { ...arguments_, content: maximum },
    })

    expect(tooLong).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('[proposal-content]') }],
    })

    expect(existsSync(join(cwd, proposals))).toBe(false)

    const content = maximum.slice(1) + '\n'

    const accepted = await pair.client.callTool({
      name,
      arguments: { ...arguments_, content },
    })

    const { id } = proposalContent(accepted)
    const listed = invoke(cwd, ['rules', 'proposals', '--json'])
    expect(listed.code).toBe(0)
    expect(JSON.parse(listed.stdout)).toMatchObject({ proposals: [{ id }] })

    const approved = invoke(cwd, ['rules', 'approve', id, '--json'])
    expect(approved.code).toBe(0)
    expect(readFileSync(join(cwd, rules, 'project.md'), 'utf8')).toBe(content)
    expect(readdirSync(join(cwd, proposals))).toEqual([])
  } finally {
    await pair.close()
  }
})

for (const version of versions) {
  const unchanged = 'Unchanged line.\n'.repeat(10)

  test.each([
    {
      description: 'one long line',
      before: 'Project rule.\n',
      content: 'long '.repeat(2_000) + '\n',
      omitted: 'long long',
      hunks: 1,
    },
    {
      description: 'a later hunk',
      before: `Old line.\n${unchanged}Old ending.\n`,
      content: `${'Every line must remain intact.\n'.repeat(450)}${unchanged}New ending.\n`,
      omitted: 'New ending.',
      hunks: 2,
    },
  ])(
    `${version} leaves a proposal with $description beyond the form cap pending`,
    async ({ before, content, omitted, hunks }) => {
      const { cwd, home } = mcpFixture()
      const path = join(cwd, rules, 'project.md')
      writeFileSync(path, before)
      let message = ''

      const pair = proposalClient({
        cwd,
        home,
        version,
        capabilities,
        answer(params) {
          expect(params).toMatchObject({
            mode: 'form',
            requestedSchema: { type: 'object', properties: {} },
          })

          if (params.mode !== 'form')
            throw new Error('Expected form elicitation.')

          expect(Object.keys(params.requestedSchema.properties)).toEqual([])
          expect(params.requestedSchema).not.toHaveProperty('required')
          message = params.message

          return accept
        },
      })

      try {
        await pair.connect()

        const result = await pair.client.callTool({
          name,
          arguments: { ...arguments_, content },
        })

        const proposal = proposalContent(result)
        const diffStart = message.indexOf('--- ')
        const diffEnd = message.indexOf('\n\nAtlas omitted')
        expect(diffStart).toBeGreaterThan(0)
        expect(diffEnd).toBeGreaterThan(diffStart)
        const visible = message.slice(diffStart, diffEnd)
        const visibleLines = visible.split('\n')
        const fullLines = proposal.diff.split('\n')
        expect(result.structuredContent).toMatchObject({ status: 'pending' })

        expect(readdirSync(join(cwd, proposals))).toEqual([
          `${proposal.id}.json`,
        ])

        expect(readFileSync(path, 'utf8')).toBe(before)
        expect(visible.length).toBeLessThanOrEqual(8_000)
        expect(proposal.diff.length).toBeGreaterThan(8_000)
        expect(proposal.diff.match(/^@@ /gm)).toHaveLength(hunks)
        expect(proposal.diff).toContain(omitted)
        expect(visible).not.toContain(omitted)
        expect(visibleLines).toEqual(fullLines.slice(0, visibleLines.length))

        const omittedCount = fullLines.length - visibleLines.length
        const unit = omittedCount === 1 ? 'line' : 'lines'
        expect(message).toContain(`Atlas omitted ${omittedCount} diff ${unit}.`)

        expect(message).toContain(
          `atlas rules approve ${proposal.id} --dry-run`,
        )
      } finally {
        await pair.close()
      }
    },
  )
}

function expectForm(params: ElicitRequestParams): void {
  expect(params).toMatchObject({
    mode: 'form',
    requestedSchema: {
      type: 'object',
      properties: { approve: { type: 'boolean' } },
      required: ['approve'],
    },
  })

  if (params.mode !== 'form') throw new Error('Expected form elicitation.')

  expect(Object.keys(params.requestedSchema.properties)).toEqual(['approve'])

  expect(params.requestedSchema.properties.approve).not.toHaveProperty(
    'default',
  )

  expect(params.message).toContain('.atlas/rules/project.md')
  expect(params.message).toContain('Show the intent.\\u202e')
  expect(params.message).toContain('-Project rule.')
  expect(params.message).toContain('+Verify changes.\\u200b\\u202e')
  expect(params.message).not.toMatch(/[\u200b\u202e]/u)
}

for (const version of versions) {
  test(`${version} ends an approved rule without a final line ending with one`, async () => {
    const { cwd, home } = mcpFixture()

    const pair = proposalClient({
      cwd,
      home,
      version,
      capabilities,
      answer: () => accept,
    })

    try {
      await pair.connect()

      const approved = await pair.client.callTool({
        name,
        arguments: { ...arguments_, file: 'ending.md', content: '# Ending' },
      })

      expect(approved.structuredContent).toMatchObject({ status: 'approved' })
      expect(proposalContent(approved).diff).not.toContain('No newline')

      expect(readFileSync(join(cwd, rules, 'ending.md'), 'utf8')).toBe(
        '# Ending\n',
      )

      expect(readdirSync(join(cwd, proposals))).toEqual([])
    } finally {
      await pair.close()
    }
  })
}
