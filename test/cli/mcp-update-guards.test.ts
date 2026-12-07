import { lstatSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { entryHash } from '../../src/mcp-management/installs.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const projectAdd = ['mcp', 'add', 'tools', '--host', 'claude', '--', 'node']

test('updates an owned project entry that has a 3 MB argument', () => {
  const { config, installs, run, calls } = workspace()
  expect(run([...projectAdd, 'old.js']).code).toBe(0)

  // Seed an installed entry that exceeds the OS limit for a single CLI argument.
  const doc = json(config)
  const records = json(installs)
  doc.mcpServers.tools.args = ['x'.repeat(3_000_000)]
  records.installs[0].sha256 = entryHash(doc.mcpServers.tools)
  save(config, doc)
  save(installs, records)

  const updated = run([...projectAdd, 'new.js'])
  expect(updated.code).toBe(0)
  expect(updated.out).toContain('Updated.')
  expect(json(config).mcpServers.tools.args).toEqual(['new.js'])
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
  expect(run(['sync', '--check']).code).toBe(0)
})

test.each(['symlink', 'hard link'])(
  'refuses a %s placed at .mcp.json after staging starts',
  (kind) => {
    const { run, calls, cwd, config, installs, root } = workspace()
    expect(run([...projectAdd, 'old.js']).code).toBe(0)

    const original = read(config)
    const record = read(installs)
    const target = join(root, 'original-mcp.json')
    const preload = join(root, 'link-during-stage.ts')
    const link = kind === 'symlink' ? 'symlinkSync' : 'linkSync'

    writeFileSync(
      preload,
      `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const { writeFileSync, renameSync, ${link} } = fs
    const config = ${JSON.stringify(config)}
    const target = ${JSON.stringify(target)}
    mock.module('node:fs', () => ({ ...fs, writeFileSync(path, value, options) {
      if (typeof path === 'number' && Buffer.isBuffer(value) &&
          value.includes('"mcpServers"') && value.includes('"new.js"')) {
        renameSync(config, target)
        ${link}(target, config${kind === 'symlink' ? ", 'file'" : ''})
      }
      writeFileSync(path, value, options)
    } }))
  `,
    )

    const refused = run([...projectAdd, 'new.js'], undefined, preload)
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('The entry changed during sync.')
    expect(read(config)).toBe(original)
    expect(read(target)).toBe(original)
    expect(read(installs)).toBe(record)
    expect(lstatSync(config).isSymbolicLink()).toBe(kind === 'symlink')
    expect(lstatSync(target).nlink).toBe(kind === 'symlink' ? 1 : 2)

    expect(
      readdirSync(cwd).some((name) => name.startsWith('.atlas-write-')),
    ).toBe(false)

    expect(calls().map((argv) => argv[1])).toEqual(['add'])
  },
)

test('refuses a splice that changes a different entry even when the result is valid JSON', () => {
  const { run, calls, config, installs, root } = workspace()
  expect(run([...projectAdd, 'old.js']).code).toBe(0)
  const doc = json(config)
  doc.mcpServers.other = { command: 'node', args: ['other.js'] }
  save(config, doc)

  const original = read(config)
  const record = read(installs)
  const preload = join(root, 'wrong-entry-span.ts')

  const scanner = new URL(
    '../../src/mcp-management/json-span.ts',
    import.meta.url,
  ).href

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import { jsonPropertySpan } from ${JSON.stringify(scanner)}
    const scan = jsonPropertySpan
    mock.module(${JSON.stringify(scanner)}, () => ({
      jsonPropertySpan(text, start, name) {
        return scan(text, start, name === 'tools' ? 'other' : name)
      },
    }))
  `,
  )

  const refused = run([...projectAdd, 'new.js'], undefined, preload)
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('The entry changed during sync.')
  expect(read(config)).toBe(original)
  expect(read(installs)).toBe(record)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})
