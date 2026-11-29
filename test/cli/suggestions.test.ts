import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { suggest } from '../../src/errors/index.ts'
import { cli, fixture, removeFixtures, run } from '../support/cli.ts'

afterEach(removeFixtures)

test('suggestions include prefixes and close edits, with preferred options first', () => {
  expect(
    suggest(
      'inst',
      ['install', 'ins', 'unrelated', 'ins'],
      new Set(['install']),
    ),
  ).toEqual(['install', 'ins'])
})

test.each([
  [['ad', 'react'], 2, 'add'],
  [['doctor', '--jsn'], 2, '--json'],
  [['add', 'reactt'], 1, 'react'],
  [['add', 'teem/review'], 1, 'team'],
  [['add', 'team/reveiw'], 1, 'team/review'],
  [['skill', 'add', 'react', '--host', 'cdoex'], 2, 'codex'],
  [['scope', 'remove', 'apps/wbe'], 1, 'apps/web'],
  [['add', 'react', '--path', 'apps/wbe'], 1, 'apps/web'],
  [['init', '--scope', 'usr'], 2, 'user'],
] as const)('suggests a correction for %j', (args, status, candidate) => {
  const cwd = fixture()
  mkdirSync(join(cwd, 'catalog/review'), { recursive: true })
  mkdirSync(join(cwd, 'apps/web'), { recursive: true })
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)
  expect(run(cwd, 'add', 'core', '--path', 'apps/web').code).toBe(0)

  const capture = (color: boolean) =>
    Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: color ? '' : '1' },
    })

  const plain = capture(false)
  const colored = capture(true)

  expect(plain.exitCode).toBe(status)
  expect(colored.exitCode).toBe(status)
  expect(plain.stdout.toString()).toBe('')
  expect(plain.stderr.toString()).toContain(`Did you mean ${candidate}?`)
  expect(colored.stderr.toString()).toContain(`\x1b[34m${candidate}\x1b[39m`)
  expect(Bun.stripANSI(colored.stderr.toString())).toBe(plain.stderr.toString())
})

test('short and empty inputs get no distant suggestions', () => {
  const packs = ['core', 'zod', 'react']

  expect(suggest('', packs)).toEqual([])
  expect(suggest('r', packs)).toEqual([])
  expect(suggest('re', packs)).toEqual(['react'])
  expect(suggest('go', packs)).toEqual([])
  expect(suggest('ios', packs)).toEqual([])
  expect(suggest('cdoe', packs)).toEqual(['core'])
})

test.each([
  [['add', 'go'], 'Unknown pack "go".', 'zod'],
  [['add', 'ios'], 'Unknown pack "ios".', 'zod'],
  [['add', 'foo'], 'Unknown pack "foo".', 'zod'],
  [['add', 're'], 'Unknown pack "re".', 'core'],
  [['cd'], 'Unknown command "cd".', 'add'],
  [['id'], 'Unknown command "id".', 'add'],
  [['skill', 'add', 'react', '--host', 'cli'], 'Unknown host "cli".', 'all'],
  [['skill', 'add', 'react', '--host='], 'Unknown host "".', 'Did you mean'],
  [[''], 'Unknown command "".', 'Did you mean'],
  [['-f'], 'Unknown option -f.', 'Did you mean'],
  [['-xv'], 'Unknown option -x.', 'Did you mean'],
  [['--a'], 'Unknown option --a.', 'Did you mean'],
  [['--x'], 'Unknown option --x.', 'Did you mean'],
] as const)('does not suggest a distant match for %j', (args, what, absent) => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)

  const { stderr } = run(cwd, ...args)

  expect(stderr).toContain(what)

  const suggestion = stderr
    .split('\n')
    .find((line) => line.includes('Did you mean'))

  expect(suggestion ?? '').not.toContain(absent)
  expect(stderr).not.toContain('-h, -v')
})

test('a mistyped host suggests only the close host', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const { stderr } = run(cwd, 'skill', 'add', 'react', '--host', 'cli')

  expect(
    stderr.split('\n').find((line) => line.includes('Did you mean')),
  ).toContain('Did you mean cline?')
})

test.each([
  [['doctr', '--json'], 'doctr', 'doctor'],
  [['ad', 'core', '--path', 'apps'], 'ad', 'add'],
])(
  'an unknown command wins over an option error for %j',
  (args, name, candidate) => {
    const result = run(fixture(), ...args)

    expect(result.code).toBe(2)
    expect(result.stderr).toContain(`Unknown command "${name}".`)
    expect(result.stderr).toContain(`Did you mean ${candidate}?`)
    expect(result.stderr).not.toContain('does not take')
  },
)
