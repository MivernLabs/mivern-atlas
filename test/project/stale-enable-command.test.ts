import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { createProject } from '../../src/project/context.ts'
import {
  enableCommand,
  staleSectionFix,
} from '../../src/project/toggles/fix.ts'
import { renderLines } from '../../src/output/index.ts'
import { childEnvironment } from '../support/child-environment.ts'
import { cli, fixture, put, read, removeFixtures } from '../support/scopes.ts'

afterEach(removeFixtures)

test('quotes the pack, scope path, home and heading for Windows', () => {
  const context = createProject(fixture(), 'user', "C:/Users/it's home")

  const stale = {
    pack: "team/it's",
    folder: "-it's app",
    entry: { heading: "-it's old", occurrence: 2 },
  }

  expect(enableCommand(context, stale, 'win32')).toBe(
    "atlas rules enable 'team/it''s' --occurrence 2 --path='-it''s app' --scope user --home='C:/Users/it''s home' \"--\" '-it''s old'",
  )
})

test('gives a manual step for an argument that Windows cannot print', () => {
  const cwd = fixture()
  const context = createProject(cwd)
  const stale = { pack: 'core', folder: undefined, entry: 'Old\theading' }

  expect(enableCommand(context, stale, 'win32')).toBeUndefined()

  expect(renderLines([staleSectionFix(context, stale, 'win32')])).toBe(
    'Remove the unprintable entry from atlas.json.',
  )

  expect(enableCommand(context, stale, 'linux')).toBe(
    'atlas rules enable core "$(printf \'Old\\theading\')"',
  )
})

test('gives a manual step for a non-dashed Windows heading with hidden characters', () => {
  const context = createProject(fixture())
  const stale = { pack: 'core', folder: undefined, entry: 'Old\u2028heading' }

  expect(enableCommand(context, stale, 'win32')).toBeUndefined()

  expect(renderLines([staleSectionFix(context, stale, 'win32')])).toBe(
    'Remove the unprintable entry from atlas.json.',
  )
})

test('always quotes a dashed PowerShell heading with a parameter separator', () => {
  const context = createProject(fixture())
  const stale = { pack: 'core', folder: undefined, entry: '-a\\b:c' }

  expect(enableCommand(context, stale, 'win32')).toBe(
    `atlas rules enable core "--" '${stale.entry}'`,
  )
})

test('a pasted stale section command keeps apostrophes in the home and heading', () => {
  const cwd = fixture()
  const home = join(cwd, "it's home")
  const manifest = '.atlas/atlas.json'
  put(home, manifest, manifestWithDisabledHeading("-it's old"))
  const env = testEnvironment(cwd)

  const step = doctorStep(home, env, '--scope', 'user', '--home', home)
  pasteInPlatformShell(step, home, env)

  expect(JSON.parse(read(home, manifest)).disabled).toBeUndefined()
}, 20_000)

test('a pasted stale section command passes a dashed heading to Atlas', () => {
  const cwd = fixture()
  const manifest = 'atlas.json'
  const contents = manifestWithDisabledHeading('-Old section')
  put(cwd, manifest, contents)
  const env = testEnvironment(fixture())

  const step = doctorStep(cwd, env)
  pasteInPlatformShell(step, cwd, env)
  expect(JSON.parse(read(cwd, manifest)).disabled).toBeUndefined()

  if (process.platform !== 'win32') return

  put(cwd, manifest, contents)

  put(
    cwd,
    'toggle.cmd',
    `@"%ATLAS_TEST_BUN%" "%ATLAS_TEST_CLI%" ${step.slice('atlas '.length)}\r\n`,
  )

  run(['cmd.exe', '/d', '/c', 'toggle.cmd'], cwd, env)
  expect(JSON.parse(read(cwd, manifest)).disabled).toBeUndefined()
}, 20_000)

function manifestWithDisabledHeading(heading: string): string {
  return JSON.stringify({
    schema: 2,
    hosts: ['codex'],
    packs: { core: '1.2.0' },
    disabled: { core: [heading] },
  })
}

function testEnvironment(home: string): NodeJS.ProcessEnv {
  return childEnvironment({
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: '',
    COPILOT_HOME: '',
    NO_COLOR: '1',
    ATLAS_TEST_BUN: process.execPath,
    ATLAS_TEST_CLI: cli,
  })
}

function doctorStep(
  cwd: string,
  env: NodeJS.ProcessEnv,
  ...scope: string[]
): string {
  const sync = Bun.spawnSync([process.execPath, cli, 'sync', ...scope], {
    cwd,
    env,
  })

  const doctor = Bun.spawnSync(
    [process.execPath, cli, 'doctor', '--json', ...scope],
    { cwd, env },
  )

  expect(sync.exitCode).toBe(0)
  expect(doctor.stderr.toString()).toBe('')
  expect(doctor.exitCode).toBe(0)

  const rows = JSON.parse(doctor.stdout.toString()) as { action?: string }[]

  const step = rows.find(({ action }) =>
    action?.startsWith('atlas rules enable '),
  )?.action

  expect(step).toBeDefined()
  expect(sync.stderr.toString()).toContain(step!)

  return step!
}

function pasteInPlatformShell(
  step: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): void {
  if (process.platform === 'win32') {
    const args = step.slice('atlas '.length)
    const script = `& $env:ATLAS_TEST_BUN $env:ATLAS_TEST_CLI ${args}\nexit $LASTEXITCODE`
    const encoded = Buffer.from(script, 'utf16le').toString('base64')

    run(
      [
        'powershell.exe',
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        encoded,
      ],
      cwd,
      env,
    )

    return
  }

  const atlas = 'atlas() { "$ATLAS_TEST_BUN" "$ATLAS_TEST_CLI" "$@"; }'
  run(['/bin/sh', '-c', `${atlas}\n${step}`], cwd, env)
}

function run(command: string[], cwd: string, env: NodeJS.ProcessEnv): void {
  const result = Bun.spawnSync(command, { cwd, env })
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
}
