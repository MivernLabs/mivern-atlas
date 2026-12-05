import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

function workspace() {
  const cwd = fixture()
  const home = fixture()

  return {
    cwd,
    home,
    put(file: string, text: string) {
      const path = join(cwd, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
    },
    read: (file: string) => readFileSync(join(cwd, file), 'utf8'),
    run(...args: string[]) {
      const { exitCode, stdout, stderr } = Bun.spawnSync(
        [process.execPath, cli, '--no-color', ...args],
        { cwd, env: githubFixtureEnvironment(home) },
      )

      return {
        code: exitCode,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
      }
    },
  }
}

const skill = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: Fixture skill.\n---\n\n${body}\n`

test('lists sources and refuses to remove aliases selected in the root, a scope or a skill', () => {
  const { cwd, put, read, run } = workspace()
  mkdirSync(join(cwd, 'app'))

  put(
    'catalog/review/1.0.0.json',
    JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      resources: [
        { kind: 'instructions', path: 'rules.md' },
        { kind: 'skill', path: 'skills/review' },
      ],
    }),
  )

  put('catalog/review/rules.md', '# Review\n')

  put(
    'catalog/review/skills/review/SKILL.md',
    skill('review', 'Check the diff.'),
  )

  expect(run('init').code).toBe(0)
  expect(run('source', 'add', 'team', './catalog').code).toBe(0)
  expect(run('source', 'add', 'spare', './spare').code).toBe(0)
  expect(run('add', 'team/review').code).toBe(0)
  expect(run('add', 'team/review', '--path', 'app').code).toBe(0)
  expect(run('skill', 'add', 'team/review', '--host', 'codex').code).toBe(0)

  const manifest = read('atlas.json')
  const listed = run('source', 'list', '--json')
  expect(listed.code).toBe(0)
  expect(listed.stderr).toBe('')

  expect(JSON.parse(listed.stdout)).toEqual([
    { alias: 'spare', kind: 'local', path: './spare' },
    { alias: 'team', kind: 'local', path: './catalog' },
  ])

  const blocked = run('source', 'remove', 'team')
  expect(blocked.code).toBe(1)
  for (const command of [
    'atlas remove team/review\n',
    'atlas remove team/review --path app',
    'atlas skill remove review',
  ])
    expect(blocked.stderr).toContain(command)

  expect(run('source', 'update', 'team', '--ref', 'main').code).toBe(2)
  const local = run('source', 'update', 'team')
  expect(local.code).toBe(0)
  expect(local.stdout).toContain('reads a local catalog')
  expect(read('atlas.json')).toBe(manifest)

  const lock = read('atlas.lock.json')
  const guidance = read('AGENTS.md')
  expect(run('source', 'remove', 'spare').code).toBe(0)
  expect(JSON.parse(read('atlas.json')).sources).toEqual({ team: './catalog' })
  expect(read('atlas.lock.json')).toBe(lock)
  expect(read('AGENTS.md')).toBe(guidance)
  expect(read('.agents/skills/review/SKILL.md')).toContain('Check the diff.')
})

test('previews and refreshes a local selection, then refuses to replace an edited copy', () => {
  const { put, read, run } = workspace()
  const source = 'local/SKILL.md'
  const copy = '.agents/skills/notes/SKILL.md'
  put(source, skill('notes', 'First.'))
  expect(run('skill', 'add', './local', '--host', 'codex').code).toBe(0)

  const listed = run('skill', 'list', '--json')
  expect(listed.code).toBe(0)
  expect(listed.stderr).toBe('')

  expect(JSON.parse(listed.stdout)).toEqual([
    { name: 'notes', source: 'path:local', revision: null, hosts: ['codex'] },
  ])

  const pin = read('atlas.skills.lock.json')
  put(source, skill('notes', 'Second.'))

  const preview = run('skill', 'update', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('Would refresh notes.')
  expect(read(copy)).toContain('First.')
  expect(read('atlas.skills.lock.json')).toBe(pin)

  expect(run('skill', 'update', 'notes', 'notes').code).toBe(0)
  expect(read(copy)).toContain('Second.')
  expect(run('skill', 'update').stdout).toContain('notes is current.')

  put(copy, skill('notes', 'My edit.'))
  put(source, skill('notes', 'Third.'))
  const blocked = run('skill', 'update')
  expect(blocked.code).toBe(1)
  expect(blocked.stderr).toContain('local edits')
  expect(read(copy)).toContain('My edit.')
  expect(run('skill', 'update', '--ref', 'main').code).toBe(2)
  expect(run('skill', 'update', 'missing').code).toBe(1)
})

test('advances a pack skill independently of the guidance pin', () => {
  const { put, read, run } = workspace()

  const publish = (version: string) => {
    put(
      `catalog/review/${version}.json`,
      JSON.stringify({
        schema: 1,
        name: 'review',
        version,
        resources: [
          { kind: 'instructions', path: 'rules.md' },
          { kind: 'skill', path: `skills/${version}/review` },
        ],
      }),
    )

    put(
      `catalog/review/skills/${version}/review/SKILL.md`,
      skill('review', version),
    )
  }

  put('catalog/review/rules.md', '# Review\n')
  publish('1.0.0')
  publish('1.1.0')
  expect(run('init').code).toBe(0)
  expect(run('source', 'add', 'team', './catalog').code).toBe(0)
  expect(run('add', 'team/review@1.0.0').code).toBe(0)
  expect(run('skill', 'add', 'team/review', '--host', 'codex').code).toBe(0)
  const manifest = read('atlas.json')

  const updated = run('skill', 'update', 'review')
  expect(updated.code).toBe(0)
  expect(read('.agents/skills/review/SKILL.md')).toContain('1.1.0')

  expect(JSON.parse(run('skill', 'list', '--json').stdout)[0].revision).toBe(
    '1.1.0',
  )

  expect(read('atlas.json')).toBe(manifest)
  expect(run('sync', '--offline').code).toBe(0)
})

test('lists and updates personal skills from an explicit home', () => {
  const { cwd, home, put, run } = workspace()
  const profile = ['--scope', 'user', '--home', home]
  put('local/SKILL.md', skill('notes', 'First.'))

  expect(
    run('skill', 'add', './local', '--host', 'codex', ...profile).code,
  ).toBe(0)

  expect(run('skill', 'list', '--json').stdout.trim()).toBe('[]')

  expect(
    JSON.parse(run('skill', 'list', '--json', ...profile).stdout)[0].hosts,
  ).toEqual(['codex'])

  put('local/SKILL.md', skill('notes', 'Second.'))
  expect(run('skill', 'update', ...profile).code).toBe(0)

  expect(
    readFileSync(join(home, '.agents/skills/notes/SKILL.md'), 'utf8'),
  ).toContain('Second.')

  expect(existsSync(join(cwd, '.atlas'))).toBe(false)
  expect(readdirSync(home)).toContain('.atlas')
})
