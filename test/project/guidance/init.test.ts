import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  existsSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { createProject, initProject } from '../../../src/project/index.ts'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import {
  deniedError,
  guidanceSupport,
  homesSupport,
  withoutWriteAccess,
} from '../../support/index.ts'

const { fixture, homeFixture, runner, userGenerated, projectGenerated } =
  guidanceSupport

const { homeTest, test } = homesSupport

homeTest(
  'user init scaffolds personal rules in an existing rules directory and renders the user line',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    const rules = join(home, '.atlas/rules')
    mkdirSync(rules, { recursive: true })
    mkdirSync(join(home, '.codex'))
    const run = runner(cwd)
    expect(run('init', ...scope).code).toBe(0)
    const personal = join(rules, 'personal.md')

    expect(readFileSync(personal, 'utf8')).toBe(
      '# Personal rules\n<!-- Add instructions that apply to your work across projects. -->\n',
    )

    expect(existsSync(join(rules, 'project.md'))).toBe(false)

    expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toContain(
      `${userGenerated}\n`,
    )

    writeFileSync(personal, '# My personal work\n')
    expect(run('init', ...scope).code).toBe(0)
    expect(readFileSync(personal, 'utf8')).toBe('# My personal work\n')
  },
)

test('init preflights all targets before publishing a rule scaffold or bridge', () => {
  const cwd = fixture()
  const run = runner(cwd)
  const rules = join(cwd, '.atlas/rules')
  mkdirSync(rules, { recursive: true })
  writeFileSync(join(cwd, 'AGENTS.md'), '<!-- atlas:end -->\n')
  expect(run('init').code).toBe(1)

  for (const path of [
    '.atlas/rules/project.md',
    'CLAUDE.md',
    'atlas.json',
    'atlas.lock.json',
  ]) {
    expect(existsSync(join(cwd, path))).toBe(false)
  }

  rmSync(join(cwd, 'AGENTS.md'))
  expect(run('init').code).toBe(0)

  expect(readFileSync(join(rules, 'project.md'), 'utf8')).toStartWith(
    '# Project rules\n',
  )

  expect(readFileSync(join(cwd, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')

  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    `${projectGenerated}\n`,
  )
})

test('init preserves scaffold and bridge files created by another writer after planning', async () => {
  const cwd = fixture()
  const rules = join(cwd, '.atlas/rules')
  const scaffold = join(rules, 'project.md')
  const bridge = join(cwd, 'CLAUDE.md')

  const project = createProject(cwd, 'project', undefined, () => {
    mkdirSync(rules, { recursive: true })
    writeFileSync(scaffold, '# Authored project rules\n')
    writeFileSync(bridge, '# Authored Claude guide\n\n@AGENTS.md\n')
  })

  await initProject(project)
  expect(readFileSync(scaffold, 'utf8')).toBe('# Authored project rules\n')

  expect(readFileSync(bridge, 'utf8')).toBe(
    '# Authored Claude guide\n\n@AGENTS.md\n',
  )

  expect(runner(cwd)('doctor').code).toBe(0)

  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    '# Authored project rules\n',
  )
})

test('rejected init leaves an absent Atlas directory absent', () => {
  const cwd = fixture()
  writeFileSync(join(cwd, 'AGENTS.md'), '<!-- atlas:end -->\n')
  expect(runner(cwd)('init').code).toBe(1)
  expect(readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('a concurrent invalid bridge makes init fail and asks the user to rerun', async () => {
  const cwd = fixture()
  const bridge = join(cwd, 'CLAUDE.md')

  const project = createProject(cwd, 'project', undefined, () => {
    writeFileSync(bridge, '# Authored Claude guide without the import\n')
  })

  await expect(initProject(project)).rejects.toThrow('Rerun atlas init')

  expect(readFileSync(bridge, 'utf8')).toBe(
    '# Authored Claude guide without the import\n',
  )

  expect(existsSync(join(cwd, 'AGENTS.md'))).toBe(false)
})

test.skipIf(process.getuid?.() === 0)(
  'init keeps the Atlas error of a refused scope write',
  () => {
    const cwd = fixture()
    const run = runner(cwd)
    const web = join(cwd, 'web')
    mkdirSync(web)

    writeFileSync(
      join(cwd, 'atlas.json'),
      '{"schema":1,"packs":{},"scopes":{"web":{"packs":{}}}}\n',
    )

    const refused = withoutWriteAccess(web, () => run('init'))

    expect(refused.code).toBe(1)

    expect(refused.stderr).toContain(
      `Atlas cannot write to web.\n  The system refused the write with ${deniedError.code}. Atlas did not finish initialization.\n  ${terminalSymbols().next} Give your user write access to web, then rerun the command.`,
    )

    expect(refused.stderr).not.toContain('Could not finish initialization')
    expect(run('init').code).toBe(0)
    expect(existsSync(join(web, 'AGENTS.md'))).toBe(true)
  },
)
