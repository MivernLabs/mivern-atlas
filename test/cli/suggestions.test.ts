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
  [['remove', 'react', '--path', 'apps/wbe'], 1, 'apps/web'],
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
