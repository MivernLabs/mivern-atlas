import {
  chmodSync,
  existsSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import {
  childEnvironment,
  diagnosticRow,
  scopesSupport,
  withoutAccess,
} from '../../support/index.ts'
import { createProject } from '../../../src/project/context.ts'
import { findScopedSections } from '../../../src/project/scopes/index.ts'

const { removeFixtures, fixture, put, read, success, cli } = scopesSupport

afterEach(removeFixtures)

const git = Bun.which('git')

// Doctor lists candidate files with git in a work tree and walks the tree
// otherwise. Atlas resolves git from PATH itself, so a PATH that names only an
// empty folder forces the walk.
const modes = [['git'], ['walk']] as const

function doctor(cwd: string, mode: 'git' | 'walk', path?: string) {
  const result = Bun.spawnSync([process.execPath, cli, 'doctor'], {
    cwd,
    env: childEnvironment({
      PATH: path ?? (mode === 'git' ? dirname(git!) : fixture()),
      CODEX_HOME: '',
      COPILOT_HOME: '',
    }),
  })

  return { code: result.exitCode, stdout: result.stdout.toString() }
}

function project(mode: 'git' | 'walk') {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')

  if (mode === 'git') {
    expect(
      Bun.spawnSync([git!, 'init', '--quiet'], {
        env: childEnvironment({}),
        cwd,
      }).exitCode,
    ).toBe(0)
  }

  return cwd
}

test.skipIf(!git).each(modes)(
  'doctor with %s finds leftover output of hidden scopes and scopes with their own atlas.json',
  (mode) => {
    const cwd = project(mode)
    const folders = ['.hidden', 'nested', 'nested/inner']
    mkdirSync(join(cwd, '.hidden'))
    mkdirSync(join(cwd, 'nested/inner'), { recursive: true })
    put(cwd, 'nested/atlas.json', '{"schema":2,"packs":{}}\n')

    for (const folder of folders) success(cwd, 'add', 'react', '--path', folder)

    // A section the nested project rendered for its own scope web names the
    // folder from the nested root, so it is not the outer scope nested/web.
    put(
      cwd,
      'nested/web/AGENTS.md',
      read(cwd, '.hidden/AGENTS.md').replace('`.hidden`', '`web`'),
    )

    expect(read(cwd, 'nested/web/AGENTS.md')).toContain('for `web` from')

    expect(doctor(cwd, mode).code).toBe(0)
    put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
    success(cwd, 'sync')
    const report = doctor(cwd, mode)
    expect(report.code).toBe(1)

    for (const folder of folders)
      expect(report.stdout).toMatch(
        diagnosticRow(
          'fail',
          `${folder}/AGENTS.md`,
          `Managed guidance remains for scope "${folder}"`,
        ),
      )

    expect(report.stdout).not.toContain('nested/web')

    for (const folder of folders) success(cwd, 'scope', 'remove', folder)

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

    expect(report.stdout).toMatch(
      diagnosticRow('ok', 'atlas.json', 'All pinned packs are available.'),
    )

    expect(report.stdout).toMatch(diagnosticRow('ok', 'AGENTS.md'))
  },
)

// A shell script stands in for git, so these cases run where /bin/sh exists.
const posix = process.platform !== 'win32'

function fakeGit(folder: string, body: string) {
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'git'), `#!/bin/sh\n${body}\n`)
  chmodSync(join(folder, 'git'), 0o755)
}

function leftover(cwd: string) {
  mkdirSync(join(cwd, 'web'))
  success(cwd, 'add', 'react', '--path', 'web')
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  success(cwd, 'sync')
}

test.skipIf(!posix)('doctor never runs a git inside the project', () => {
  const cwd = project('walk')
  leftover(cwd)
  // A shell redirection needs no other command on PATH.
  fakeGit(join(cwd, 'bin'), `: > "${join(cwd, 'ran')}"`)
  const report = doctor(cwd, 'walk', join(cwd, 'bin'))
  expect(existsSync(join(cwd, 'ran'))).toBe(false)
  expect(report.stdout).toContain('Managed guidance remains for scope "web"')
})

test.skipIf(!posix)(
  'the scope search walks the tree when git is too slow',
  () => {
    const cwd = project('walk')
    leftover(cwd)
    const bin = fixture()
    fakeGit(bin, 'exec sleep 30')
    const started = Date.now()

    const found = findScopedSections(createProject(cwd), {
      path: bin,
      timeout: 200,
    })

    expect(Date.now() - started).toBeLessThan(10_000)
    expect(found.map(({ folder }) => folder)).toEqual(['web'])
  },
)

test.skipIf(!git).each(modes)(
  'doctor with %s skips an AGENTS.md that git lists through a linked folder',
  (mode) => {
    const cwd = project(mode)
    leftover(cwd)

    if (mode === 'git')
      expect(
        Bun.spawnSync([git!, 'add', 'web/AGENTS.md'], {
          env: childEnvironment({}),
          cwd,
        }).exitCode,
      ).toBe(0)

    const outside = fixture()
    renameSync(join(cwd, 'web'), join(outside, 'web'))
    symlinkSync(join(outside, 'web'), join(cwd, 'web'), 'dir')
    const report = doctor(cwd, mode)
    expect(report.stdout).not.toContain('web/AGENTS.md')
    expect(report.code).toBe(0)
  },
)

// Git leaves out ignored folders, which the walk enters. A leftover only the
// walk reports shows that git mode lists files with git.
test.skipIf(!git)(
  'doctor with git skips a leftover in an ignored folder that the walk reports',
  () => {
    const cwd = project('git')
    leftover(cwd)
    put(cwd, '.gitignore', 'web/\n')
    const message = 'Managed guidance remains for scope "web"'
    expect(doctor(cwd, 'git').stdout).not.toContain(message)
    expect(doctor(cwd, 'walk').stdout).toContain(message)
  },
)

test.skipIf(!git || !posix)(
  'doctor never runs the fsmonitor program a repository configures',
  () => {
    const cwd = project('git')
    leftover(cwd)
    const bin = fixture()
    const ran = join(bin, 'ran')
    fakeGit(bin, `: > "${ran}"`)

    expect(
      Bun.spawnSync([git!, 'config', 'core.fsmonitor', join(bin, 'git')], {
        env: childEnvironment({}),
        cwd,
      }).exitCode,
    ).toBe(0)

    const report = doctor(cwd, 'git')
    expect(existsSync(ran)).toBe(false)
    expect(report.stdout).toContain('Managed guidance remains for scope "web"')
  },
)

// Whether this disk finds a file under a name in another case.
function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// On a case-insensitive disk the index can spell a folder in another case
// than the disk. Doctor matches the two and reports the disk's spelling. A
// project folder whose name has no letters must not hide that.
test.skipIf(!git || !caseInsensitiveDisk()).each([[''], ['2024']])(
  'doctor with git finds a leftover that the index spells in another case (folder %p)',
  (name) => {
    const cwd = join(project('walk'), name)
    mkdirSync(join(cwd, '.atlas'), { recursive: true })
    put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')

    expect(
      Bun.spawnSync([git!, 'init', '--quiet'], {
        env: childEnvironment({}),
        cwd,
      }).exitCode,
    ).toBe(0)

    leftover(cwd)

    const gitIn = (...args: string[]) => {
      const result = Bun.spawnSync([git!, ...args], {
        env: childEnvironment({}),
        cwd,
      })

      expect(result.exitCode).toBe(0)

      return result.stdout.toString().trim()
    }

    const blob = gitIn('hash-object', '-w', 'web/AGENTS.md')

    gitIn(
      'update-index',
      '--add',
      '--cacheinfo',
      `100644,${blob},Web/AGENTS.md`,
    )

    expect(
      gitIn('ls-files', '-co', '--exclude-standard', '--', '*AGENTS.md'),
    ).toBe('AGENTS.md\nWeb/AGENTS.md')

    expect(doctor(cwd, 'git').stdout).toMatch(
      diagnosticRow(
        'fail',
        'web/AGENTS.md',
        'Managed guidance remains for scope "web"',
      ),
    )
  },
)
