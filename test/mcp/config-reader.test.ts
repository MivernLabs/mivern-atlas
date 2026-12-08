import { expect, test } from 'bun:test'
import { type DriverTarget } from '../../src/mcp-management/driver.ts'
import { configReader } from '../../src/mcp-management/inspection.ts'
import { mcpServersTables } from '../../src/mcp-management/json-tables.ts'

function stubTarget(
  file: string,
  readSnapshot: NonNullable<DriverTarget['readSnapshot']>,
): DriverTarget {
  return {
    kind: 'supported',
    file,
    writer: {
      method: 'atlas',
      format: 'json-comments-no-trailing-commas',
      tables: mcpServersTables,
    },
    expectedEntry: ({ command }) => ({ command }),
    read: () => readSnapshot().entries,
    readSnapshot,
    add: () => Promise.resolve(),
    remove: () => Promise.resolve(),
  }
}

test('configReader caches an absent shared file so later hosts see the same snapshot', () => {
  const file = '/virtual/shared/mcp.json'
  let reads = 0
  let present = false

  const readSnapshot: NonNullable<DriverTarget['readSnapshot']> = () => {
    reads++

    if (!present) {
      present = true

      return { entries: {} }
    }

    return {
      entries: { b: { command: 'node', args: ['b.js'] } },
      text: '{"mcpServers":{"b":{"command":"node","args":["b.js"]}}}\n',
    }
  }

  const read = configReader()
  const kiro = read(stubTarget(file, readSnapshot))
  const junie = read(stubTarget(file, readSnapshot))

  expect(reads).toBe(1)
  expect(kiro).toEqual({ kind: 'read', entries: {} })
  expect(junie).toBe(kiro)
})
