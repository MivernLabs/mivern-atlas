import { join } from 'node:path'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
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
        stderr: commandStderr(result.stderr.toString(), args).replaceAll(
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

test('scope list styles paths and packs, and scope removal sends warnings to stderr', () => {
  const cwd = fixture()

  function run(...args: string[]) {
    return Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: '' },
    })
  }

  expect(run('init').exitCode).toBe(0)
  mkdirSync(join(cwd, 'api'))
  mkdirSync(join(cwd, 'web'))
  expect(run('add', 'react', '--path', 'api').exitCode).toBe(0)
  expect(run('add', 'react', '--path', 'web').exitCode).toBe(0)
  const scopes = run('scope', 'list')
  expect(scopes.stdout.toString()).toContain('\x1b[36mapi\x1b[39m')
  expect(scopes.stdout.toString()).toContain('\x1b[1mreact@1.0.0\x1b[22m')
  expect(scopes.stderr.toString()).toBe('')

  copyFileSync(join(cwd, 'api', 'AGENTS.md'), join(cwd, 'web', 'AGENTS.md'))
  const removal = run('scope', 'remove', 'web')
  expect(removal.exitCode).toBe(0)
  expect(removal.stdout.toString()).toContain('\x1b[32mRemoved\x1b[39m')
  expect(removal.stdout.toString()).not.toContain('belongs to scope')
  expect(removal.stderr.toString()).toContain('\x1b[33m!\x1b[39m')
  expect(removal.stderr.toString()).toContain('belongs to scope api')
})

test('a dry-run skill install uses the info symbol', () => {
  const cwd = fixture()
  expect(cliSupport.run(cwd, 'init').code).toBe(0)

  const preview = cliSupport.run(
    cwd,
    'skill',
    'add',
    'react',
    '--host',
    'codex',
    '--dry-run',
  )

  expect(preview.code).toBe(0)
  expect(preview.stdout).toStartWith(`${terminalSymbols().info} install:`)
  expect(preview.stderr).toBe('')

  const installed = cliSupport.run(
    cwd,
    'skill',
    'add',
    'react',
    '--host',
    'codex',
  )

  expect(installed.code).toBe(0)
  expect(installed.stdout).toStartWith(`${terminalSymbols().ok} install:`)
})

test('pack hints exclude ambiguous skill names and offer a working selector', () => {
  const cwd = fixture()
  const { run } = cliSupport
  const pack = join(cwd, 'catalog', 'demo')
  const paths = ['first/review', 'second/review', 'skills/audit']

  for (const path of paths) {
    mkdirSync(join(pack, path), { recursive: true })

    writeFileSync(
      join(pack, path, 'SKILL.md'),
      '---\nname: audit\ndescription: Audit fixture\n---\n\nAudit this.\n',
    )
  }

  writeFileSync(join(pack, 'README.md'), '# Demo pack\n')

  writeFileSync(
    join(pack, '1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'demo',
      version: '1.0.0',
      resources: [
        { kind: 'instructions', path: 'README.md' },
        ...paths.map((path) => ({ kind: 'skill', path })),
      ],
    }),
  )

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)
  const added = run(cwd, 'add', 'team/demo')

  expect(added.code).toBe(0)
  expect(added.stdout).not.toContain('--name review')
  expect(added.stdout).toContain('atlas skill add team/demo --name audit')

  expect(
    run(
      cwd,
      'skill',
      'add',
      'team/demo',
      '--name',
      'audit',
      '--host',
      'codex',
      '--dry-run',
    ).code,
  ).toBe(0)
})
