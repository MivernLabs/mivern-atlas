import { join } from 'node:path'
import { symlinkSync, mkdirSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { homesSupport, schemaSupport, shownPath } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { put, runner } = schemaSupport

afterEach(removeFixtures)

test('a looping CODEX_HOME stops commands without --home and is skipped with one', () => {
  const home = directory('atlas-home-')
  const outside = directory('atlas-outside-')
  const cwd = directory('atlas-cwd-')
  // Without a hosts list Atlas detects Codex by looking at CODEX_HOME.
  put(join(home, '.atlas/atlas.json'), '{"schema":1,"packs":{}}')
  symlinkSync('loop', join(outside, 'loop'))
  const loop = join(outside, 'loop')
  const run = runner(cwd, { HOME: home, CODEX_HOME: loop })

  for (const args of [['init'], ['sync'], ['doctor'], ['hosts']]) {
    const result = run(...args, '--scope', 'user')
    expect(result.code).toBe(1)
    expect(result.stdout + result.stderr).toContain('ELOOP')
  }

  const explicit = run('init', '--scope', 'user', '--home', home)
  expect(explicit.stderr).toBe('')
  expect(explicit.code).toBe(0)
  mkdirSync(join(home, '.codex'))

  expect(run('sync', '--scope', 'user', '--home', home).stderr).toContain(
    `Ignored CODEX_HOME ${shownPath(loop)}`,
  )
})

test('a broken host setting for a host the profile does not use changes nothing', () => {
  const home = directory('atlas-home-')
  mkdirSync(join(home, '.claude'))

  put(
    join(home, '.atlas/atlas.json'),
    '{"schema":1,"packs":{},"hosts":["claude"]}',
  )

  symlinkSync('missing', join(home, 'dangling'))

  const run = runner(directory('atlas-cwd-'), {
    CODEX_HOME: 'dangling',
    COPILOT_HOME: 'dangling',
  })

  // doctor first detects hosts without the profile's list, as main does, so it is not checked here.
  for (const args of [['update'], ['sync']]) {
    const result = run(...args, '--scope', 'user', '--home', home)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
  }
})

test('a --home that is a broken link gets the usual message', () => {
  const base = directory('atlas-broken-home-')
  const home = join(base, 'home')
  symlinkSync(join(base, 'missing'), home)
  const run = runner(base)

  for (const args of [['init'], ['sync']]) {
    const result = run(...args, '--scope', 'user', '--home', home)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Repair the linked destination')
  }

  const doctor = run('doctor', '--scope', 'user', '--home', home)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(terminalSymbols().fail)
  expect(doctor.stdout).toContain('Repair the linked destination')
})

const reviewSkill =
  '---\nname: review-check\ndescription: Review fixture.\n---\n\nBody.\n'

test('hosts warns about an ignored host home that cannot be resolved, and skill add does not resolve unused ones', () => {
  const home = directory('atlas-home-')
  const outside = directory('atlas-outside-')
  const cwd = directory('atlas-cwd-')
  mkdirSync(join(home, '.codex'))
  put(join(cwd, 'review-check/SKILL.md'), reviewSkill)
  symlinkSync(join(outside, 'missing'), join(outside, 'dangling'))

  const hosts = runner(cwd, { CODEX_HOME: join(outside, 'dangling') })(
    'hosts',
    '--scope',
    'user',
    '--home',
    home,
    '--json',
  )

  expect(hosts.code).toBe(0)

  expect(hosts.stderr).toContain(
    `Ignored CODEX_HOME ${shownPath(join(outside, 'dangling'))} because it cannot be resolved and is outside the selected home.`,
  )

  expect(() => JSON.parse(hosts.stdout)).not.toThrow()

  // A profile for Claude only: skill add never looks at CODEX_HOME, even a looping one or one through a file.
  put(
    join(home, '.atlas/atlas.json'),
    '{"schema":2,"packs":{},"hosts":["claude"]}',
  )

  symlinkSync('loop', join(home, 'loop'))
  put(join(home, 'file'), 'not a folder\n')

  for (const value of [join(home, 'loop'), join(home, 'file/codex')]) {
    const added = runner(cwd, { CODEX_HOME: value })(
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--scope',
      'user',
      '--home',
      home,
    )

    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  }
})
