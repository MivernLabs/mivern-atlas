import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']
const command = ['--', 'node', 'tools.js']

function addWith(...flags: string[]): string[] {
  return ['mcp', 'add', 'tools', '--host', 'devin', ...flags, ...command]
}

const windows = process.platform === 'win32'
const configVariable = windows ? 'APPDATA' : 'XDG_CONFIG_HOME'

test('Devin refuses project scope when the CLI would edit an enclosing repository', () => {
  const { root, run, snapshot, calls } = workspace()
  mkdirSync(join(root, '.git'))
  const before = snapshot()

  const explicit = run(addWith())
  expect(explicit.code).toBe(2)

  expect(explicit.err).toContain(
    `Devin CLI edits ${portablePath(join(root, '.devin', 'mcp_config.json'))} at the repository root, not the Atlas project.`,
  )

  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

// Devin CLI 3000.15.14 stops at a .jj folder, not a .jj file, so it passes
// the project and edits the enclosing repository.
test('Devin looks past a .jj file at the project root to an enclosing .git folder', () => {
  const { root, cwd, run, snapshot, calls } = workspace()
  mkdirSync(join(root, '.git'))
  writeFileSync(join(cwd, '.jj'), '')
  const before = snapshot()

  const result = run(addWith())
  expect(result.code).toBe(2)

  expect(result.err).toContain(
    `Devin CLI edits ${portablePath(join(root, '.devin', 'mcp_config.json'))} at the repository root`,
  )

  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

// Windows needs extra rights for file symlinks, so this runs elsewhere.
test.skipIf(windows)(
  'Devin treats a dangling .git link above the project as a repository marker',
  () => {
    const { root, run, snapshot, calls } = workspace()
    symlinkSync(join(root, 'missing'), join(root, '.git'))
    const before = snapshot()

    const result = run(addWith())
    expect(result.code).toBe(2)
    expect(result.err).toContain('at the repository root')
    expect(snapshot()).toEqual(before)
    expect(calls()).toEqual([])
  },
)

// An EACCES check is not portable here. lstat of a .git entry fails with
// EACCES only when its parent folder denies search, and then Atlas cannot
// enter the project inside that folder either.

test('Devin refuses when the config folder link changes before its CLI runs', () => {
  const { root, run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const base = join(root, 'config-base')
  const target = join(root, 'real-settings')
  const link = join(base, 'devin')
  const file = join(target, 'mcp_config.json')
  mkdirSync(base)
  mkdirSync(target)
  writeFileSync(file, '{ "mcpServers": {} }\n')
  symlinkSync(target, link, windows ? 'junction' : 'dir')

  const preload = join(root, 'swap-devin-link.ts')

  // Point the link at a missing folder after Atlas resolved it.
  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const readFileSync = fs.readFileSync
    let swapped = false
    mock.module('node:fs', () => ({
      ...fs,
      readFileSync(path, options) {
        const result = readFileSync(path, options)
        if (!swapped && path === ${JSON.stringify(file)}) {
          swapped = true
          fs.rmSync(${JSON.stringify(link)})
          fs.symlinkSync(${JSON.stringify(join(root, 'missing'))}, ${JSON.stringify(link)}, ${JSON.stringify(windows ? 'junction' : 'dir')})
        }
        return result
      },
    }))
  `,
  )

  const result = run(addWith(...userScope), { [configVariable]: base }, preload)

  expect(result.code).toBe(1)

  expect(result.err).toContain(
    `Devin would edit a different file than ${portablePath(file)}. Replace the link in the config folder path and rerun Atlas.`,
  )

  expect(read(file)).toBe('{ "mcpServers": {} }\n')
  expect(calls()).toEqual([])
})

test('Devin and Antigravity sharing one user config file both fail in either order', () => {
  const { root, home, run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const base = join(root, 'config-base')
  const shared = join(home, '.gemini', 'config')
  const file = join(shared, 'mcp_config.json')
  mkdirSync(base)
  mkdirSync(shared, { recursive: true })
  writeFileSync(file, '{}\n')
  symlinkSync(shared, join(base, 'devin'), windows ? 'junction' : 'dir')

  for (const hosts of [
    ['devin', 'antigravity'],
    ['antigravity', 'devin'],
  ]) {
    const result = run(
      [
        'mcp',
        'add',
        'tools',
        ...userScope,
        ...hosts.flatMap((host) => ['--host', host]),
        ...command,
      ],
      { [configVariable]: base },
    )

    expect(result.code).toBe(1)
    expect(result.err).toContain('MCP tools (devin)')
    expect(result.err).toContain('MCP tools (antigravity)')

    expect(result.err).toContain(
      'but use different MCP writers: antigravity, devin. Give each host its own config directory.',
    )

    expect(read(file)).toBe('{}\n')
  }

  expect(calls()).toEqual([])
})
