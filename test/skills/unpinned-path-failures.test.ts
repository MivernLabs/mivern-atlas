import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  unpinnedPathFixture as setup,
  deniedPath,
} from '../support/unpinned-paths.ts'
import { prepareSkillSync, SkillSyncFailure } from '../../src/skills/index.ts'
import {
  deniedError,
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { homeTest, test } = homesSupport

const { run } = skillsSupport

const skipPermissions = process.platform === 'win32' || process.getuid?.() === 0
const lockFailure = 'Missing or stale lock for skill "review-check".'

test.skipIf(process.platform === 'win32')(
  'sync without a personal guide reports the skill failure beside an unreadable recorded path',
  () => {
    const destination = `${'x'.repeat(256)}/old`
    const { cwd, root, flags } = setup('skills-only', destination)
    const path = shownPath(join(root, destination))
    const readFailure = `Atlas cannot resolve skill path ${path} (ENAMETOOLONG).`

    expect(expectPathFailure(cwd, flags, readFailure)).toContain(readFailure)
  },
)

test('sync without a personal guide skips advice from an invalid recorded route', () => {
  const { cwd, flags } = setup(
    'skills-only',
    'review-check/old',
    'not-a-host/old',
  )

  const sync = run(cwd, 'sync', ...flags)
  expect(sync.code).toBe(1)

  expect(sync.stderr).toContain(
    `Skill "review-check" did not sync. ${lockFailure}`,
  )

  expect(sync.stderr).not.toContain('Invalid recorded path')
  expect(sync.stderr).not.toContain('Atlas found a skill copy')

  const doctor = run(cwd, 'doctor', ...flags)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).toContain(lockFailure)
  expect(doctor.stdout).not.toContain('Atlas found a skill copy')
})

for (const profile of ['project', 'personal', 'skills-only'] as const) {
  test.skipIf(skipPermissions)(
    `skill validation keeps the original failure and names the unreadable path in ${profile} scope`,
    async () => {
      const { cwd, root, scope, home, flags } = setup(profile, 'held/old')
      const held = join(root, 'held')
      mkdirSync(join(held, 'old'), { recursive: true })
      const readFailure = `Atlas cannot resolve skill path ${shownPath(join(held, 'old'))} (${deniedError.code}). Give Atlas access to every folder along that path, then rerun.`
      const prepared = await prepareSkillSync(cwd, { scope, flags: '' }, home)

      withoutAccess(held, () => {
        let failure: unknown

        try {
          prepared.validate()
        } catch (error) {
          failure = error
        }

        expect(failure).toBeInstanceOf(SkillSyncFailure)

        expect(failure).toMatchObject({
          message: expect.stringContaining(lockFailure),
          unreadablePaths: new Map([[join(held, 'old'), readFailure]]),
        })

        const sync = run(cwd, 'sync', '--dry-run', ...flags)
        expect(sync.code).toBe(1)
        expect(sync.stderr).toContain(readFailure)

        if (profile === 'skills-only') {
          expect(sync.stderr).toContain(lockFailure)
        }

        const doctor = run(cwd, 'doctor', ...flags)
        expect(doctor.code).toBe(1)
        expect(doctor.stderr).toBe('')
        expect(doctor.stdout).toContain(lockFailure)
        expect(doctor.stdout.split(readFailure)).toHaveLength(2)
      })
    },
  )
}

function expectPathFailure(cwd: string, flags: string[], readFailure: string) {
  for (const args of [[], ['--dry-run']]) {
    const sync = run(cwd, 'sync', ...flags, ...args)
    expect(sync.code).toBe(1)
    const skill = sync.stderr.indexOf(lockFailure)
    const path = sync.stderr.indexOf(readFailure)
    const next = sync.stderr.indexOf('Fix the skill, then run')
    expect(skill).toBeGreaterThanOrEqual(0)
    expect(path).toBeGreaterThan(skill)
    expect(next).toBeGreaterThan(path)
  }

  const doctor = run(cwd, 'doctor', ...flags)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).toContain(lockFailure)

  return doctor.stdout
}

test.skipIf(skipPermissions)(
  'sync and doctor name a recorded link into a locked folder',
  () => {
    const { cwd, root, flags } = setup('skills-only', 'links/old')
    const held = join(root, 'held')
    const link = join(root, 'links/old')
    mkdirSync(join(held, 'old'), { recursive: true })
    mkdirSync(join(root, 'links'))
    symlinkSync('../held/old', link, 'dir')

    withoutAccess(held, () => {
      const readFailure = deniedPath(link)
      const doctor = expectPathFailure(cwd, flags, readFailure)
      expect(doctor.split(readFailure)).toHaveLength(2)
    })
  },
)

test.skipIf(process.platform === 'win32')(
  'sync and doctor name a chain of 41 links and leave finite loops alone',
  () => {
    const { cwd, root, flags } = setup('skills-only', 'links/old')
    const links = join(root, 'links')
    const copy = join(links, 'old')
    mkdirSync(links)
    symlinkSync('hop1', copy, 'dir')

    for (let index = 1; index < 41; index++) {
      symlinkSync(`hop${index + 1}`, join(links, `hop${index}`), 'dir')
    }

    const readFailure = `Atlas cannot resolve skill path ${shownPath(copy)} (ELOOP). It leads through more than 40 links. Shorten the chain of links, then rerun.`
    expect(expectPathFailure(cwd, flags, readFailure)).toContain(readFailure)

    for (const target of ['old', 'other']) {
      const loop = setup('skills-only', 'links/old')
      const links = join(loop.root, 'links')
      mkdirSync(links)
      symlinkSync(target, join(links, 'old'), 'dir')

      if (target === 'other') symlinkSync('old', join(links, 'other'), 'dir')

      for (const args of [[], ['--dry-run']]) {
        const sync = run(loop.cwd, 'sync', ...loop.flags, ...args)
        expect(sync.stderr).toContain(lockFailure)
        expect(sync.stderr).not.toContain('ELOOP')
        expect(sync.stderr).not.toContain('Atlas found a skill copy')
      }

      const doctor = run(loop.cwd, 'doctor', ...loop.flags)
      expect(doctor.stdout).toContain(lockFailure)
      expect(doctor.stdout).not.toContain('ELOOP')
      expect(doctor.stdout).not.toContain('Atlas found a skill copy')
    }
  },
)

homeTest.skipIf(skipPermissions)(
  'a recorded path below a locked folder gets one doctor row through the home alias',
  () => {
    const requested = '.agents/skills/old'
    const { cwd, root, flags } = setup('skills-only', requested)
    const folder = join(root, '.agents/skills')
    mkdirSync(join(folder, 'old'), { recursive: true })

    withoutAccess(folder, () => {
      const message = deniedPath(join(root, requested))
      const doctor = expectPathFailure(cwd, flags, message)

      const pathRows = doctor
        .split('\n')
        .filter((line) => line.includes('Atlas cannot resolve skill path'))

      expect(pathRows).toHaveLength(1)
      expect(pathRows[0]).toContain(message)
    })
  },
)

for (const host of ['claude', 'agents']) {
  test.skipIf(process.platform === 'win32')(
    `doctor reports a selected pin with an overlong path recorded for ${host} and continues its skill checks`,
    () => {
      const destination = `${'x'.repeat(256)}/old`

      const { cwd, root, flags } = setup(
        'project',
        destination,
        `.${host}/skills/old`,
        { oldHost: 'claude' },
      )

      const doctor = run(cwd, 'doctor', ...flags)
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).toContain(lockFailure)

      expect(doctor.stdout).toContain(
        `Atlas cannot resolve skill path ${shownPath(join(root, destination))} (ENAMETOOLONG).`,
      )

      expect(doctor.stdout).not.toContain('ENAMETOOLONG: name too long')
    },
  )
}

test.skipIf(skipPermissions)(
  'an unreadable skipped skill destination cannot hide another skill failure',
  () => {
    const { cwd, root, flags } = setup(
      'skills-only',
      'held/old',
      '.agents/skills/old',
      { oldHost: 'codex' },
    )

    const held = join(root, 'held')
    mkdirSync(join(held, 'old'), { recursive: true })

    withoutAccess(held, () => {
      const readFailure = deniedPath(join(held, 'old'))
      const doctor = expectPathFailure(cwd, flags, readFailure)

      expect(doctor).toContain(
        'its hosts (codex) are not active on this machine',
      )

      expect(doctor).toContain(readFailure)
    })
  },
)
