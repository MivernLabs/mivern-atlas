import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { cliSupport } from '../support/index.ts'

const { cli, removeFixtures, fixture, run } = cliSupport

afterEach(removeFixtures)

test('supports contextual help and distinguishes usage errors', () => {
  const cwd = fixture()
  const help = run(cwd, 'add', '--help')
  expect(help.code).toBe(0)
  expect(help.stdout).toContain('atlas add [<pack>...]')
  const missing = run(cwd, 'add')
  expect(missing.code).toBe(2)
  expect(missing.stderr).toContain('atlas add <pack>')
  expect(run(cwd, '--json').code).toBe(2)

  const home = run(cwd, 'add', 'core', '--home', cwd)
  expect(home.code).toBe(2)

  expect(home.stderr).toContain(
    '--home requires --scope user except with atlas hosts, atlas sync, atlas doctor, atlas mcp serve, atlas source update or atlas source remove.',
  )

  expect(run(cwd, 'hosts', '--home', cwd).code).toBe(0)
  expect(run(cwd, 'source', 'update', 'missing', '--home', cwd).code).toBe(1)
  expect(run(cwd, 'source', 'remove', 'missing', '--home', cwd).code).toBe(1)
})

test('help for a known action shows its own options, notes and examples', () => {
  const cwd = fixture()
  const parent = run(cwd, 'skill', '--help')
  const add = run(cwd, 'skill', 'add', '-h')

  expect(add.code).toBe(0)
  expect(add.stderr).toBe('')
  expect(add.stdout).toContain('Usage  atlas skill add <source> [options]')
  expect(add.stdout).toContain('--name <folder>')

  expect(add.stdout).toContain(
    'With a direct GitHub URL, pass both --ref and --path.',
  )

  expect(add.stdout).toContain('Run atlas hosts for supported IDs.')
  expect(add.stdout).toContain('atlas skill add react@1.0.0 --host codex')
  expect(add.stdout).not.toContain('atlas skill list')
  expect(add.stdout).not.toContain('For `skill update`')
  expect(add.stdout).not.toContain('For removal')
  expect(add.stdout).not.toContain('--json')
  expect(parent.stdout).toContain('atlas skill list')
  expect(parent.stdout).toContain('For `skill update`')
  expect(run(cwd, 'skill', 'typo', '--help')).toEqual(parent)

  const remove = run(cwd, 'skill', 'remove', '--help')
  expect(remove.stdout).toContain('Run atlas hosts for supported IDs.')

  const list = run(cwd, 'scope', 'list', '--help')
  expect(list.stdout).toContain('Print scopes as JSON')
  expect(list.stdout).not.toContain('scope remove')
  expect(list.stdout).not.toContain('Removal preserves')

  expect(run(cwd, 'skill', 'add', '--help', '--json').code).toBe(2)
})

test('points mcp serve callers to the scope tool input', () => {
  const result = run(fixture(), 'mcp', 'serve', '--scope', 'user')

  expect(result.code).toBe(2)
  expect(result.stderr).toContain('MCP tools take scope as a tool input.')
})

// Sync stops at .atlas first, so the unreadable AGENTS.md is a later stop.
// Sync never stops on a missing CLAUDE.md import.
test('doctor preserves structured output for broken project paths', () => {
  const cwd = fixture()
  writeFileSync(join(cwd, '.atlas'), 'not a directory')
  mkdirSync(join(cwd, 'AGENTS.md'))
  const result = run(cwd, 'doctor', '--json')
  expect(result.code).toBe(1)
  expect(result.stderr).toBe('')
  const diagnostics = JSON.parse(result.stdout)

  expect(
    diagnostics.map(({ ok, file }: { ok: boolean; file: string }) => ({
      ok,
      file,
    })),
  ).toEqual([
    { ok: false, file: '.atlas' },
    { ok: true, file: 'AGENTS.md' },
    { ok: false, file: 'CLAUDE.md' },
  ])
})

test('skill add rejects --name for a local directory or GitHub URL', () => {
  const cwd = fixture()

  for (const source of [
    './skills',
    join(cwd, 'skills'),
    'https://github.com/example/skills',
  ]) {
    const result = run(cwd, 'skill', 'add', source, '--name', 'review')
    expect(result.code).toBe(2)

    expect(result.stderr).toContain(
      '--name selects a skill from a pack. For a local directory, pass the skill folder as the source. For a GitHub URL, pass the skill folder with --path.',
    )
  }
})

test('help lines align and each command has contextual examples in both color modes', () => {
  const cwd = fixture()

  function help(color: boolean, ...args: string[]) {
    const result = Bun.spawnSync([process.execPath, cli, ...args, '--help'], {
      cwd,
      env: { ...process.env, NO_COLOR: color ? '' : '1', FORCE_COLOR: '1' },
    })

    expect(result.exitCode).toBe(0)
    expect(result.stderr.toString()).toBe('')

    return result.stdout.toString()
  }

  const plain = help(false)
  const colored = help(true)
  expect(plain).not.toContain('—')
  expect(plain).toContain('Turn off color. Overrides NO_COLOR and FORCE_COLOR')
  expect(plain).toContain('Force color. Overrides NO_COLOR and FORCE_COLOR')
  expect(colored).toContain('\x1b[34matlas <command> [options]\x1b[39m')
  expect(Bun.stripANSI(colored)).toBe(plain)
  const list = plain.split('Commands\n')[1]?.split('\n\n')[0]
  const rows = list?.split('\n') ?? []
  expect(rows).toHaveLength(32)

  expect(
    rows.map(
      (row) =>
        row.trimStart().search(/ {2,}/) +
        (row.trimStart().match(/ {2,}/)?.[0].length ?? 0),
    ),
  ).toEqual(
    Array(rows.length).fill('source add <alias> <path-or-repo>'.length + 2),
  )

  expect(plain).toContain('  explain [<path>]')
  expect(plain).toContain('  mcp add <name>')
  expect(plain).toContain('  mcp remove <name>')
  expect(plain).toContain('  mcp list')
  expect(plain).toContain('  mcp serve')
  expect(plain).toContain('  pack validate [<dir>]')
  expect(plain).toContain('  scope list')
  expect(plain).toContain('  scope remove <path>')
  expect(plain).toContain('  source list')
  expect(plain).toContain('  source update <alias>')
  expect(plain).toContain('  source remove <alias>')
  expect(plain).toContain('  skill list')
  expect(plain).toContain('  skill update [<name>...]')
  expect(plain).toContain('  skill remove <name>')
  expect(plain).toContain('  rules disable <pack> <heading>')
  expect(plain).toContain('  rules enable <pack> <heading>')
  expect(plain).toContain('  rules proposals')
  expect(plain).toContain('  rules approve <id>')
  expect(plain).toContain('  rules decline <id>')

  for (const command of [
    'init',
    'import',
    'add',
    'remove',
    'update',
    'sync',
    'doctor',
    'explain',
    'mcp',
    'scope',
    'source',
    'skill',
    'hosts',
    'pack',
    'packs',
    'rules',
    'completion',
  ]) {
    const contextual = help(false, command)
    expect(contextual).toContain(`Usage  atlas ${command}`)
    expect(contextual).toContain(`\nExamples\n  atlas ${command}`)
    expect(Bun.stripANSI(help(true, command))).toBe(contextual)
  }

  expect(help(false, 'skill')).toContain(
    'Select one skill from a pack by its folder name',
  )

  expect(help(false, 'skill')).toContain(
    'With a direct GitHub URL, pass both --ref and --path. For `skill update`, pass --ref and Atlas reuses the recorded path.',
  )

  expect(help(false, 'doctor')).toContain('Print diagnostics as JSON')

  expect(help(false, 'mcp')).toContain(
    'atlas mcp add <name> [options] -- <command> [args...]',
  )
}, 30_000)
