import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

test('remove refuses a concurrent edit that lands between the plan check and the removal read', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  const edited =
    JSON.stringify(
      { mcpServers: { tools: { type: 'stdio', command: 'manual-edit' } } },
      null,
      2,
    ) + '\n'

  const record = read(installs)
  const preload = join(root, 'edit-before-remove.ts')

  // Overwrite right after apply.ts's pre-remove target.read() and before removeJsonMcpEntry reads.
  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const readFileSync = fs.readFileSync
    let reads = 0
    mock.module('node:fs', () => ({
      ...fs,
      readFileSync(path, options) {
        const result = readFileSync(path, options)
        if (path === ${JSON.stringify(file)}) {
          reads++
          // Read 1: plan inspection, read 2: apply.ts pre-remove read.
          if (reads === 2) fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(edited)})
        }
        return result
      },
    }))
  `,
  )

  const removed = run(['mcp', 'remove', 'tools'], undefined, preload)
  expect(removed.code).toBe(1)
  expect(removed.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(edited)
  expect(read(installs)).toBe(record)
})

test('refuses symlinked project folder, symlinked config file, and concurrent edits during staging', () => {
  const { cwd, installs, root, run } = workspace()
  const add = ['mcp', 'add', 'tools', '--host', 'antigravity', '--', 'node']

  const externalDir = join(root, 'external-agents')
  mkdirSync(externalDir)

  symlinkSync(
    externalDir,
    join(cwd, '.agents'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const linkedDir = run([...add, 'old.js'])
  expect(linkedDir.code).toBe(1)
  expect(linkedDir.err).toContain('symlink')
  rmSync(join(cwd, '.agents'))

  expect(run([...add, 'old.js']).code).toBe(0)
  const file = join(cwd, '.agents', 'mcp_config.json')
  const original = read(file)
  const record = read(installs)
  const externalFile = join(root, 'target-mcp.json')
  renameSync(file, externalFile)
  symlinkSync(externalFile, file, 'file')

  const linkedFile = run([...add, 'new.js'])
  expect(linkedFile.code).toBe(1)
  expect(linkedFile.err).toContain('symlink')
  expect(lstatSync(file).isSymbolicLink()).toBe(true)
  expect(read(externalFile)).toBe(original)
  expect(read(installs)).toBe(record)

  rmSync(file)
  renameSync(externalFile, file)
  const external = read(file) + ' '
  const preload = join(root, 'edit-json-during-stage.ts')

  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const write = fs.writeFileSync
    mock.module('node:fs', () => ({ ...fs, writeFileSync(path, value, options) {
      if (typeof path === 'number' && Buffer.isBuffer(value) && value.includes('"new.js"'))
        write(${JSON.stringify(file)}, ${JSON.stringify(external)})
      write(path, value, options)
    } }))
  `,
  )

  const raced = run([...add, 'new.js'], undefined, preload)
  expect(raced.code).toBe(1)
  expect(raced.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(external)
  expect(read(installs)).toBe(record)

  expect(
    readdirSync(join(cwd, '.agents')).some((name) =>
      name.startsWith('.atlas-write-'),
    ),
  ).toBe(false)

  expect(run(['sync']).out).toContain('Updated.')
  expect(json(file).mcpServers.tools.args).toEqual(['new.js'])
})

test('adding to a new config file refuses to overwrite a file created before the final create', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  const concurrent =
    '{\n  "mcpServers": {\n    "remote": {\n      "command": "keep"\n    }\n  }\n}\n'

  const preload = join(root, 'appear-before-create.ts')

  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const { linkSync, renameSync, writeFileSync } = fs
    let created = false
    const race = (dest) => {
      if (!created && dest === ${JSON.stringify(file)}) {
        created = true
        writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(concurrent)})
      }
    }
    mock.module('node:fs', () => ({
      ...fs,
      linkSync(existingPath, newPath) {
        race(newPath)
        return linkSync(existingPath, newPath)
      },
      renameSync(oldPath, newPath) {
        race(newPath)
        return renameSync(oldPath, newPath)
      },
    }))
  `,
  )

  const added = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 's.js'],
    undefined,
    preload,
  )

  expect(added.code).toBe(1)
  expect(added.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(concurrent)
  expect(existsSync(installs)).toBe(false)

  expect(
    readdirSync(join(cwd, '.cursor')).some((name) =>
      name.startsWith('.atlas-write-'),
    ),
  ).toBe(false)
})
