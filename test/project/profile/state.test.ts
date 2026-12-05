import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  existsSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { personalProfileSupport, homesSupport } from '../../support/index.ts'

const { fixture, homeFixture, runner, put, localSkill, json } =
  personalProfileSupport

const { homeTest } = homesSupport

homeTest.each([
  ['atlas.json', 'rules/personal.md', ['source', 'add', 'other', 'catalog']],
  ['atlas.lock.json', 'atlas.json', ['sync']],
  [
    'atlas.skills.lock.json',
    'rules/personal.md',
    ['skill', 'add', './my-skill', '--host', 'codex'],
  ],
  ['atlas.skills.json', 'atlas.lock.json', ['add', 'react']],
] as const)(
  'rejects a personal %s link to %s before changing any destinations',
  (state, linked, args) => {
    const cwd = fixture()
    const home = homeFixture()
    const base = join(home, '.atlas')
    mkdirSync(join(home, '.codex'))
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    put(join(cwd, 'my-skill/SKILL.md'), localSkill)
    const target = join(base, linked)
    const original = readFileSync(target)
    const stateFile = join(base, state)
    rmSync(stateFile, { force: true })
    symlinkSync(target, stateFile)
    const guidance = join(home, '.codex/AGENTS.md')
    rmSync(guidance)
    const rejected = run([...args])
    expect(rejected.code).toBe(1)
    expect(rejected.stderr).toContain('Atlas state')
    expect(readFileSync(target)).toEqual(original)
    expect(existsSync(guidance)).toBe(false)
    expect(existsSync(join(home, '.agents'))).toBe(false)
  },
)

homeTest(
  'personal init seeds no packs and remove restores the empty profile without changing the project',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    mkdirSync(join(home, '.claude'))
    const run = runner(cwd, home)
    const profile = join(home, '.atlas')
    const guidance = join(home, '.claude/CLAUDE.md')
    expect(run(['init']).code).toBe(0)
    expect(json(join(profile, 'atlas.json')).packs).toEqual({})
    expect(json(join(profile, 'atlas.lock.json')).packs).toEqual({})
    const initial = readFileSync(guidance)
    expect(initial.toString()).not.toContain('<!-- pack:')
    expect(run(['add', 'react']).code).toBe(0)

    expect(readFileSync(guidance, 'utf8')).toContain(
      '<!-- pack: react@1.0.0 -->',
    )

    expect(run(['remove', 'react', '--path', 'web']).code).toBe(2)
    expect(run(['remove', 'react']).code).toBe(0)
    expect(json(join(profile, 'atlas.json')).packs).toEqual({})
    expect(json(join(profile, 'atlas.lock.json')).packs).toEqual({})
    expect(readFileSync(guidance)).toEqual(initial)
    expect(readdirSync(cwd)).toEqual([])
  },
)

homeTest(
  "personal commands refuse .atlas linked to another project's state",
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const other = join(home, 'independent-project')
    const manifest = '{"schema":1,"packs":{}}\n'
    put(join(other, 'atlas.json'), manifest)
    symlinkSync(other, join(home, '.atlas'), 'dir')
    const run = runner(cwd, home)

    for (const args of [['init'], ['source', 'add', 'mine', '.'], ['sync']]) {
      const result = run(args)
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('.atlas must be a real directory')
    }

    expect(readFileSync(join(other, 'atlas.json'), 'utf8')).toBe(manifest)
    expect(readdirSync(other)).toEqual(['atlas.json'])
  },
)

homeTest(
  'profile ignore maintenance preserves authored bytes and appends only missing rules',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    const ignore = join(home, '.atlas/.gitignore')
    const generated = readFileSync(ignore, 'utf8')
    const authored = Buffer.from([35, 32, 255, 13, 10])

    const withMissingRule = Buffer.concat([
      authored,
      Buffer.from(
        generated.replace('/skill-installs.json\n', '') + '/local-only',
      ),
    ])

    writeFileSync(ignore, withMissingRule)
    expect(run(['sync']).code).toBe(0)

    const expected = Buffer.concat([
      withMissingRule,
      Buffer.from('\r\n/skill-installs.json\r\n'),
    ])

    expect(readFileSync(ignore)).toEqual(expected)
    expect(run(['sync']).code).toBe(0)
    expect(readFileSync(ignore)).toEqual(expected)
  },
)
