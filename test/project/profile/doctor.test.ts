import { join } from 'node:path'
import { mkdirSync, rmSync, existsSync, symlinkSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, personalProfileSupport } from '../../support/index.ts'

const { homeTest } = homesSupport

const { fixture, homeFixture, put, localSkill, runner, json } =
  personalProfileSupport

homeTest(
  'doctor warns about a missing guidance manifest for a home with only skills',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    put(join(cwd, 'my-skill/SKILL.md'), localSkill)
    const run = runner(cwd, home)
    expect(run(['skill', 'add', './my-skill', '--host', 'claude']).code).toBe(0)
    const doctor = run(['doctor', '--json'])
    expect(doctor.code).toBe(0)

    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        file: '~/.atlas/atlas.json',
        message: expect.stringContaining('No personal guidance profile'),
      }),
    )
  },
)

homeTest(
  'personal sync restores an explicit host that this machine installed',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    mkdirSync(join(home, '.claude'))
    put(join(cwd, 'local-review/SKILL.md'), localSkill)
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)

    expect(
      run(['skill', 'add', './local-review', '--host', 'codex']).code,
    ).toBe(0)

    rmSync(join(home, '.agents'), { recursive: true })
    const doctor = run(['doctor'])
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain('missing from its recorded install path')
    expect(run(['sync', '--dry-run']).stdout).toContain('install:')
    const synced = run(['sync'])
    expect(synced.code).toBe(0)
    expect(synced.stdout).not.toContain('Skipped')

    expect(existsSync(join(home, '.agents/skills/local-review/SKILL.md'))).toBe(
      true,
    )

    expect(run(['doctor']).code).toBe(0)
  },
)

homeTest(
  'personal sync and doctor skip an explicit host that a cloned profile never installed',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    mkdirSync(join(home, '.claude'))
    put(join(cwd, 'local-review/SKILL.md'), localSkill)
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)

    expect(
      run(['skill', 'add', './local-review', '--host', 'codex']).code,
    ).toBe(0)

    // A clone carries the portable profile files but not this machine's install records.
    rmSync(join(home, '.agents'), { recursive: true })
    rmSync(join(home, '.atlas/skill-installs.json'))

    const note =
      'Skipped local-review: its hosts (codex) are not active on this machine.'

    for (const args of [['sync', '--dry-run'], ['sync'], ['doctor']]) {
      const result = run(args)
      expect(result.code).toBe(0)

      expect(args[0] === 'doctor' ? result.stdout : result.stderr).toContain(
        note,
      )
    }

    expect(existsSync(join(home, '.agents'))).toBe(false)
  },
)

homeTest.each([[['codex']], [['codex', 'claude']]])(
  'personal sync with --host %s does not count skill routes from an older lock as install records',
  (hosts: string[]) => {
    const cwd = fixture()
    const home = homeFixture()
    mkdirSync(join(home, '.claude'))
    put(join(cwd, 'local-review/SKILL.md'), localSkill)
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    const add = ['skill', 'add', './local-review']
    expect(run([...add, ...hosts.flatMap((id) => ['--host', id])]).code).toBe(0)

    // A cloned profile whose lock still holds a codex route from an older
    // version. Claude is detected on this machine, codex is not.
    rmSync(join(home, '.agents'), { recursive: true })
    rmSync(join(home, '.atlas/skill-installs.json'))
    const lockPath = join(home, '.atlas/atlas.skills.lock.json')
    const lock = json(lockPath)
    const route = '.agents/skills/local-review'

    lock.skills['local-review'].paths = [
      { requested: route, destination: route },
    ]

    put(lockPath, JSON.stringify(lock))

    const first = run(['sync'])
    expect(first.code).toBe(0)

    const second = run(['sync'])
    expect(second.code).toBe(0)

    if (hosts.length === 1) {
      expect(first.stderr).toContain('Skipped local-review')
      expect(second.stderr).toContain('Skipped local-review')
    } else {
      expect(first.stderr).toContain('Left recorded skill copy')
      expect(second.stderr).toBe('')
    }

    const doctor = run(['doctor'])
    expect(doctor.code).toBe(0)
    expect(doctor.stderr).toBe('')

    expect(existsSync(join(home, '.agents'))).toBe(false)

    expect(existsSync(join(home, '.claude/skills/local-review/SKILL.md'))).toBe(
      hosts.includes('claude'),
    )
  },
)

homeTest(
  'personal source registration and doctor warn about a catalog resolved outside the profile',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const profile = join(home, '.atlas')
    const catalog = join(cwd, 'catalog')
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    put(join(catalog, 'example/1.0.0.md'), '# External catalog\n')
    symlinkSync(catalog, join(profile, 'linked'), 'dir')

    const note =
      'Source "outside" resolves outside ~/.atlas. This profile is not portable with this source.'

    const added = run(['source', 'add', 'outside', join(profile, 'linked')])
    expect(added.code).toBe(0)
    expect(added.stderr).toContain(note)
    const doctor = run(['doctor', '--json'])
    expect(doctor.code).toBe(0)

    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({ level: 'warn', message: note }),
    )
  },
)
