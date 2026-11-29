import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { afterEach, expect, test } from 'bun:test'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { cliSupport } from '../support/index.ts'
import { commandStderr } from '../support/command-stderr.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('styled status views keep the same text and send warnings to stderr', () => {
  const symbols = terminalSymbols()

  function capture(force: boolean) {
    const cwd = fixture()
    const home = fixture()

    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      NO_COLOR: force ? '' : '1',
      FORCE_COLOR: '1',
      CODEX_HOME: '',
      CLAUDE_CONFIG_DIR: '',
    }

    function run(...args: string[]) {
      const result = Bun.spawnSync([process.execPath, cli, ...args], {
        cwd,
        env,
      })

      expect(result.exitCode).toBe(0)

      return {
        stdout: result.stdout
          .toString()
          .replaceAll(cwd.replaceAll('\\', '/'), '<project>'),
        stderr: commandStderr(result.stderr.toString()).replaceAll(
          home.replaceAll('\\', '/'),
          '<home>',
        ),
      }
    }

    const init = run('init')
    const add = run('add', 'react')
    const pin = run('add', 'core@1.0.0')
    const update = run('update')
    rmSync(join(cwd, 'atlas.lock.json'))
    const sync = run('sync')
    const skill = run('skill', 'add', 'react', '--host', 'codex')
    const remove = run('remove', 'react')
    run('init', '--scope', 'user', '--home', home)

    const source = run(
      'source',
      'add',
      'team',
      'catalog',
      '--scope',
      'user',
      '--home',
      home,
    )

    return { init, add, pin, update, sync, skill, remove, source }
  }

  const plain = capture(false)
  const colored = capture(true)

  for (const name of Object.keys(plain) as (keyof typeof plain)[]) {
    expect(colored[name].stdout).toContain('\x1b[')
    expect(Bun.stripANSI(colored[name].stdout)).toBe(plain[name].stdout)
    expect(Bun.stripANSI(colored[name].stderr)).toBe(plain[name].stderr)
  }

  expect(plain.add.stdout).toBe(
    `${symbols.ok} Selected react@1.0.0 and synced guidance.\n  react includes the remote-data-ownership skill. Run atlas skill add react to install it.\n`,
  )

  expect(colored.add.stdout).toContain(
    '\x1b[32mSelected\x1b[39m \x1b[1mreact@1.0.0\x1b[22m and synced guidance.',
  )

  expect(colored.add.stdout).toContain('\x1b[34matlas skill add react\x1b[39m')
  expect(colored.update.stdout).toContain('1.\x1b[34m2.0\x1b[39m')
  expect(plain.update.stdout).toContain('current')
  expect(plain.source.stdout).toBe(`${symbols.ok} Added source team.\n`)

  expect(plain.source.stderr).toContain(
    `${symbols.warn} Source "team" resolves outside ~/.atlas.`,
  )

  expect(colored.source.stderr).toContain('\x1b[33m!\x1b[39m')
})
