import { join } from 'node:path'
import { mkdirSync, symlinkSync, rmSync, existsSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { version } from '../../package.json'
import {
  homesSupport,
  schemaSupport,
  withoutAccess,
  deniedError,
} from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { put, runner, layout, main, read, root } = schemaSupport

afterEach(removeFixtures)

test('an instruction file linked to itself stops sync as on main', () => {
  const home = directory('atlas-home-')
  const cwd = directory('atlas-cwd-')

  put(
    join(home, '.atlas/atlas.json'),
    '{"schema":1,"packs":{},"hosts":["codex"]}',
  )

  mkdirSync(join(home, '.codex'))
  symlinkSync('AGENTS.override.md', join(home, '.codex/AGENTS.override.md'))
  const synced = runner(cwd)('sync', '--scope', 'user', '--home', home)
  expect(synced.code).toBe(1)
  expect(synced.stderr).toContain('ELOOP')
})

test('a skill add during an upgrading write is refused by the manifest lock', async () => {
  const { base, real, link, state } = layout({ manifest: main.guidance })
  const scope = ['--scope', 'user', '--home', link]
  let concurrent: { code: number; stderr: string } | undefined

  const { createProject, updatePacks } =
    await import('../../src/project/index.ts')

  await updatePacks(
    createProject(base, 'user', link, () => {
      concurrent ??= runner(base)(
        'skill',
        'add',
        'personal/notes@1.0.0',
        '--host',
        'codex',
        ...scope,
      )
    }),
  )

  expect(concurrent?.code).toBe(1)
  expect(concurrent?.stderr).toContain('Atlas has a write lock.')
  expect(JSON.parse(read(join(state, 'atlas.json'))).schema).toBe(2)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  expect(runner(base)('sync', ...scope).code).toBe(0)
  expect(existsSync(join(real, '.agents/skills/notes-check'))).toBe(false)
})

test('an upgrading update during a skill add is refused by the manifest lock', async () => {
  // No guidance pin uses the source, so the skill may read it from its folder.
  const { base, real, link, state } = layout({ manifest: main.neither })
  const scope = ['--scope', 'user', '--home', link]
  let concurrent: { code: number; stderr: string } | undefined
  const { installSkillLines } = await import('../../src/skills/index.ts')

  // skill add reads the schema 1 source, then an update tries to upgrade it before the publish.
  await installSkillLines(
    base,
    'personal/notes@1.0.0',
    {
      scope: 'user',
      flags: ` --scope user --home ${link}`,
      home: link,
      hosts: ['codex'],
    },
    () => {
      concurrent ??= runner(base)('update', ...scope)
    },
  )

  expect(concurrent?.code).toBe(1)
  expect(concurrent?.stderr).toContain('Atlas has a write lock.')
  expect(read(join(state, 'atlas.json'))).toBe(main.neither)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  expect(runner(base)('sync', ...scope).code).toBe(0)

  expect(read(join(real, '.agents/skills/notes-check/SKILL.md'))).toContain(
    'Notes fixture.',
  )
})

test.skipIf(root)(
  'reports a denied state folder as an unexpected error',
  () => {
    const home = directory('atlas-home-')
    const run = runner(home)
    expect(run('init', '--scope', 'user', '--home', home).code).toBe(0)

    withoutAccess(join(home, '.atlas'), () => {
      const synced = run('sync', '--scope', 'user', '--home', home)
      expect(synced.code).toBe(1)

      expect(synced.stderr).toBe(
        [
          `${terminalSymbols().fail} ${deniedError.text}, lstat '${join(home, '.atlas/.gitignore')}'`,
          `  Atlas ${version}`,
          `  ${terminalSymbols().next} Report this error at https://github.com/MivernLabs/mivern-atlas/issues/new.`,
          '',
        ].join('\n'),
      )
    })
  },
)
