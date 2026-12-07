import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import os, { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { type HostId } from '../../src/hosts/index.ts'
import { childEnvironment } from './child-environment.ts'
import { cli, fixture, removeFixtures } from './cli.ts'

afterEach(removeFixtures)

test('isolates the test process and child home lookups', () => {
  const home = process.env.HOME
  expect(home).toContain('atlas-test-home-')
  expect(process.env.USERPROFILE).toBe(home!)
  expect(homedir()).toBe(home!)
  expect(os.homedir()).toBe(home!)
  expect(process.env.CODEX_HOME).toBeUndefined()
  expect(process.env.GEMINI_CLI_HOME).toBeUndefined()
  expect(process.env.COPILOT_HOME).toBeUndefined()
  expect(process.env.CLAUDE_CONFIG_DIR).toBeUndefined()
  expect(process.env.XDG_CONFIG_HOME).toBeUndefined()

  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `const { HOME, USERPROFILE, CODEX_HOME, GEMINI_CLI_HOME, COPILOT_HOME,
               CLAUDE_CONFIG_DIR, XDG_CONFIG_HOME } = process.env
       console.log(JSON.stringify({
         HOME, USERPROFILE, CODEX_HOME, GEMINI_CLI_HOME, COPILOT_HOME,
         CLAUDE_CONFIG_DIR, XDG_CONFIG_HOME, homedir: require('node:os').homedir(),
       }))`,
    ],
    { env: childEnvironment({}) },
  )

  expect(child.exitCode).toBe(0)

  expect(JSON.parse(child.stdout.toString())).toEqual({
    HOME: home,
    USERPROFILE: home,
    homedir: home,
  })
})

test('the child environment uses USERPROFILE when HOME is absent and honors explicit deletions', () => {
  const originalHome = process.env.HOME
  const profile = process.env.USERPROFILE

  try {
    delete process.env.HOME

    expect(childEnvironment({})).toMatchObject({
      HOME: profile,
      USERPROFILE: profile,
    })

    expect(childEnvironment({ HOME: undefined })).toMatchObject({
      HOME: undefined,
      USERPROFILE: profile,
    })

    expect(childEnvironment({ USERPROFILE: undefined })).toMatchObject({
      HOME: profile,
      USERPROFILE: undefined,
    })
  } finally {
    if (originalHome === undefined) delete process.env.HOME
    else process.env.HOME = originalHome
  }
})

test('personal init and host detection use the home supplied to the child', () => {
  const suiteHome = homedir()
  const before = readdirSync(suiteHome)
  const cwd = fixture()
  const home = fixture()

  const env = childEnvironment({
    HOME: home,
    PATH: '',
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
  })

  const hosts = Bun.spawnSync(
    [process.execPath, cli, 'hosts', '--scope', 'user', '--json'],
    { cwd, env },
  )

  expect(hosts.exitCode).toBe(0)

  const detected = JSON.parse(hosts.stdout.toString()) as {
    id: HostId
    detected: boolean
  }[]

  expect(detected.filter(({ detected }) => detected)).toEqual([])

  mkdirSync(join(home, '.codex'))
  mkdirSync(join(home, '.copilot'))

  const init = Bun.spawnSync(
    [process.execPath, cli, 'init', '--scope', 'user'],
    {
      cwd,
      env,
    },
  )

  expect(init.exitCode).toBe(0)
  expect(existsSync(join(home, '.codex', 'config.toml'))).toBe(true)
  expect(existsSync(join(home, '.codex', 'AGENTS.md'))).toBe(true)

  expect(existsSync(join(home, '.copilot', 'copilot-instructions.md'))).toBe(
    true,
  )

  // Bun can create its own cache before this test takes the snapshot.
  expect(readdirSync(suiteHome)).toEqual(before)

  expect(
    before.filter((entry) =>
      [
        '.atlas',
        '.codex',
        '.copilot',
        'AGENTS.md',
        'config.toml',
        'copilot-instructions.md',
      ].includes(entry),
    ),
  ).toEqual([])
})
