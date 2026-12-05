import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import { version } from '../../package.json'
import { takeLock } from '../../src/files/index.ts'
import { cli, fixture, removeFixtures, run } from '../support/cli.ts'

afterEach(removeFixtures)

function capture(
  cwd: string,
  args: string[],
  color: boolean,
  options: {
    preload?: string
    debug?: boolean
  } = {},
) {
  const prefix = options.preload ? ['--preload', options.preload] : []

  return Bun.spawnSync([process.execPath, ...prefix, cli, ...args], {
    cwd,
    env: githubFixtureEnvironment(fixture(), {
      PATH: '',
      GH_TOKEN: '',
      GITHUB_TOKEN: '',
      ATLAS_DEBUG: options.debug ? '1' : '',
      NO_COLOR: color ? '' : '1',
      FORCE_COLOR: '1',
    }),
  })
}

function checkView(
  invoke: (color: boolean) => ReturnType<typeof capture>,
  what: string,
  code = 1,
) {
  const plain = invoke(false)
  const colored = invoke(true)
  const stderr = plain.stderr.toString()

  expect(plain.exitCode).toBe(code)
  expect(colored.exitCode).toBe(code)
  expect(stderr).toContain(what)

  expect(colored.stderr.toString()).toContain(
    code === 0 ? '\x1b[33m' : '\x1b[31m',
  )

  expect(Bun.stripANSI(colored.stderr.toString())).toBe(stderr)

  if (code !== 0) expect(plain.stdout.toString()).toBe('')

  return stderr
}

test('explains a missing .atlas directory and gives the initialization command', () => {
  const cwd = fixture()

  const stderr = checkView(
    (color) => capture(cwd, ['sync'], color),
    'Missing .atlas directory.',
  )

  expect(stderr).toContain('Run atlas init in the project root.')
  expect(stderr).not.toContain(version)
})

test('explains a held write lock and points at the lock path', () => {
  const cwd = fixture()

  expect(run(cwd, 'init').code).toBe(0)

  const lock = takeLock(
    join(cwd, '.atlas/.write-lock'),
    () => new Error('Fixture lock already held.'),
  )

  try {
    const stderr = checkView(
      (color) => capture(cwd, ['add', 'core'], color),
      'Atlas has a write lock.',
    )

    expect(stderr).toContain(
      'remove .atlas/.write-lock and rerun your command.',
    )

    expect(stderr).not.toContain(version)
  } finally {
    lock.release()
  }
})

test('shows how to preserve edits to the owned guidance section', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)

  const path = join(cwd, 'AGENTS.md')

  writeFileSync(
    path,
    readFileSync(path, 'utf8').replace(
      '<!-- atlas:end -->',
      'Edited guidance.\n<!-- atlas:end -->',
    ),
  )

  const stderr = checkView(
    (color) => capture(cwd, ['sync'], color),
    'The Atlas section in AGENTS.md was edited.',
  )

  expect(stderr).toContain(
    'Move those edits into .atlas/rules/*.md, then run atlas sync.',
  )

  expect(stderr).not.toContain(version)
})

test('warns when a GitHub-looking path is registered as local', () => {
  const args = ['source', 'add', 'team', 'github.com/acme/guidance']

  const warning = checkView(
    (color) => {
      const cwd = fixture()

      expect(run(cwd, 'init').code).toBe(0)
      const result = capture(cwd, args, color)

      expect(readFileSync(join(cwd, 'atlas.json'), 'utf8')).toContain(
        '"team": "github.com/acme/guidance"',
      )

      return result
    },
    '"github.com/acme/guidance" is not a folder here. Atlas registered it as a local path.',
    0,
  )

  expect(warning).toContain(
    'atlas source add <new-alias> https://github.com/acme/guidance --ref <commit>',
  )
})

test('reports the GitHub rate limit and reset time without a version or debug stack', () => {
  const cwd = fixture()
  const preload = join(cwd, 'rate-limit.ts')

  expect(run(cwd, 'init').code).toBe(0)

  writeFileSync(
    preload,
    `
    globalThis.fetch = async () => new Response('{}', {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' },
    })
  `,
  )

  const args = [
    'source',
    'add',
    'team',
    'https://github.com/acme/guidance',
    '--ref',
    'refs/heads/main',
  ]

  const stderr = checkView(
    (color) => capture(cwd, args, color, { preload, debug: true }),
    'The GitHub API rate limit was reached.',
  )

  expect(stderr).toContain('It resets at 2027-01-15T08:00:00.000Z.')

  expect(stderr).toContain(
    'Set GH_TOKEN or GITHUB_TOKEN or sign in with gh for a higher limit',
  )

  expect(stderr).not.toContain(version)
  expect(stderr).not.toContain('at getJson')
})

test('includes the Atlas version and issue link on unexpected errors and prints a stack on request', () => {
  const cwd = fixture()
  const preload = join(cwd, 'unexpected.ts')

  writeFileSync(
    preload,
    "process.cwd = () => { throw new TypeError('Unexpected test failure.') }",
  )

  const args = ['update']

  const stderr = checkView(
    (color) => capture(cwd, args, color, { preload }),
    'Unexpected test failure.',
  )

  expect(stderr).toContain(`Atlas ${version}`)

  expect(stderr).toContain(
    'https://github.com/MivernLabs/mivern-atlas/issues/new',
  )

  expect(stderr).not.toContain('TypeError')

  const debug = checkView(
    (color) => capture(cwd, args, color, { preload, debug: true }),
    'TypeError: Unexpected test failure.',
  )

  expect(debug).toContain('unexpected.ts:')
})
