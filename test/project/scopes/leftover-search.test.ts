import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { scopesSupport, withoutAccess } from '../../support/index.ts'

const { removeFixtures, fixture, put, success, cli } = scopesSupport

afterEach(removeFixtures)

const git = Bun.which('git')

// Doctor lists candidate files with git in a work tree and walks the tree
// otherwise. Without git on PATH, it always walks.
const modes = [['git'], ['walk']] as const

function doctor(cwd: string, mode: 'git' | 'walk') {
  const result = Bun.spawnSync([process.execPath, cli, 'doctor'], {
    cwd,
    env: {
      ...process.env,
      PATH: mode === 'git' ? dirname(git!) : '',
      CODEX_HOME: '',
      COPILOT_HOME: '',
    },
  })

  return { code: result.exitCode, stdout: result.stdout.toString() }
}

function project(mode: 'git' | 'walk') {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')

  if (mode === 'git') {
    expect(Bun.spawnSync([git!, 'init', '--quiet'], { cwd }).exitCode).toBe(0)
  }

  return cwd
}

test.skipIf(!git).each(modes)(
  'doctor with %s finds leftover output of hidden scopes and scopes with their own atlas.json',
  (mode) => {
    const cwd = project(mode)
    mkdirSync(join(cwd, '.hidden'))
    put(cwd, 'nested/atlas.json', '{"schema":2,"packs":{}}\n')
    success(cwd, 'add', 'react', '--path', '.hidden')
    success(cwd, 'add', 'react', '--path', 'nested')
    expect(doctor(cwd, mode).code).toBe(0)
    put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
    success(cwd, 'sync')
    const report = doctor(cwd, mode)
    expect(report.code).toBe(1)

    for (const folder of ['.hidden', 'nested'])
      expect(report.stdout).toContain(
        `FAIL ${folder}/AGENTS.md: Managed guidance remains for scope "${folder}"`,
      )

    for (const folder of ['.hidden', 'nested'])
      success(cwd, 'scope', 'remove', folder)

    expect(doctor(cwd, mode).code).toBe(0)
  },
)

test.skipIf(!git || process.getuid?.() === 0).each(modes)(
  'doctor with %s skips an unreadable folder and runs its other checks',
  (mode) => {
    const cwd = project(mode)
    mkdirSync(join(cwd, 'web'))
    success(cwd, 'add', 'react', '--path', 'web')
    put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
    success(cwd, 'sync')
    mkdirSync(join(cwd, 'vendor/deep'), { recursive: true })

    const report = withoutAccess(join(cwd, 'vendor'), () => doctor(cwd, mode))

    expect(report.code).toBe(1)
    expect(report.stdout).not.toContain('vendor')
    expect(report.stdout).toContain('Managed guidance remains for scope "web"')

    expect(report.stdout).toContain(
      'OK atlas.json: All pinned packs are available.',
    )

    expect(report.stdout).toContain('OK AGENTS.md:')
  },
)
