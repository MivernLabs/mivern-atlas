import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

const spliceVerifyModule = new URL(
  '../../src/mcp-management/json-splice-verify.ts',
  import.meta.url,
).href

test('verifier checks the planned replace, not the copy handed to the writer', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  const commented = [
    '{',
    '  "mcpServers": {',
    '    "tools": {',
    '      "type": "stdio",',
    '      "command": "node",',
    '      "args": ["old.js"] /* keep block comment */',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, commented)
  const record = read(installs)

  const marker = ' /* keep block comment */'
  const commentStart = commented.indexOf(marker)
  const commentEnd = commentStart + marker.length
  const preload = join(root, 'widening-copy.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as verify from ${JSON.stringify(spliceVerifyModule)}
    const copy = verify.copySplices
    mock.module(${JSON.stringify(spliceVerifyModule)}, () => ({
      ...verify,
      copySplices(splices) {
        return copy(splices).map((splice) =>
          splice.end === ${commentStart} ? { ...splice, end: ${commentEnd} } : splice,
        )
      },
    }))
  `,
  )

  const replaced = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'new.js'],
    undefined,
    preload,
  )

  expect(replaced.code).toBe(1)
  expect(replaced.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(commented)
  expect(read(installs)).toBe(record)
})
