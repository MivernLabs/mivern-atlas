import { join } from 'node:path'
import { mkdirSync, rmSync, existsSync, symlinkSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, personalProfileSupport } from '../../support/index.ts'

const { homeTest } = homesSupport
const { fixture, homeFixture, put, localSkill, runner } = personalProfileSupport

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
  'personal sync and doctor report a fixed-host skill when that host is absent',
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

    const note =
      'Skipped local-review: its hosts (codex) are not active on this machine.'

    for (const args of [['sync', '--dry-run'], ['sync'], ['doctor']]) {
      const result = run(args)
      expect(result.code).toBe(0)
      expect(result.stdout).toContain(note)
    }

    expect(existsSync(join(home, '.agents'))).toBe(false)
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
    expect(added.stdout).toContain(note)
    const doctor = run(['doctor', '--json'])
    expect(doctor.code).toBe(0)

    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({ level: 'warn', message: note }),
    )
  },
)
