import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'
import { deniedPath, unpinnedPathFixture } from '../support/unpinned-paths.ts'

const { test } = homesSupport
const { fixture, homeFixture, run, success } = skillsSupport
const skipPermissions = process.platform === 'win32' || process.getuid?.() === 0
const longDestination = `${'x'.repeat(256)}/old`

const systemLimitNote =
  'It leads through more links than Atlas or the system can follow. Shorten the chain of links, then rerun.'

const overLimitNote =
  'It leads through more than 40 links. Shorten the chain of links, then rerun.'

const cycleNote = 'It leads into a loop of links. Fix the loop, then rerun.'

function makeChain(
  links: string,
  hops: number,
  target: string,
  start = 0,
): void {
  mkdirSync(links, { recursive: true })

  for (let index = start; index < start + hops; index++) {
    symlinkSync(
      index === start + hops - 1 ? target : `hop${index + 1}`,
      join(links, `hop${index}`),
      'dir',
    )
  }
}

function markedChainFixture(hops: number, firstTarget?: string) {
  const setup = unpinnedPathFixture(
    'skills-only',
    'links/hop0/old',
    '.agents/skills/old',
    { oldHost: 'codex', keepReviewPin: true },
  )

  const links = join(setup.root, 'links')
  mkdirSync(join(links, 'real/old'), { recursive: true })
  writeFileSync(join(links, 'real/old/.atlas-skill.json'), '{}\n')

  if (firstTarget !== undefined) {
    symlinkSync(firstTarget, join(links, 'hop0'), 'dir')
    makeChain(links, hops, 'real', 1)
  } else {
    makeChain(links, hops, 'real')
  }

  const lockPath = join(setup.root, '.atlas/atlas.skills.lock.json')

  return {
    ...setup,
    links,
    lockPath,
    lockBefore: readFileSync(lockPath, 'utf8'),
  }
}

function expectNamedPathStop(
  cwd: string,
  flags: string[],
  message: string,
  rawText?: string,
) {
  for (const args of [['--dry-run'], []]) {
    const sync = run(cwd, 'sync', ...flags, ...args)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(message)
    expect(sync.stderr).not.toContain('Skill "old" did not sync.')

    if (rawText) expect(sync.stderr).not.toContain(rawText)
  }

  const doctor = run(cwd, 'doctor', ...flags)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).toContain(message)
  expect(doctor.stdout).not.toContain('Skill "old" did not sync.')

  if (rawText) expect(doctor.stdout).not.toContain(rawText)
}

function expectCleanAbsent(
  cwd: string,
  flags: string[],
  forbidden: string,
): void {
  for (const args of [['--dry-run'], []]) {
    const sync = run(cwd, 'sync', ...flags, ...args)
    expect(sync.code).toBe(0)
    expect(sync.stderr).not.toContain(forbidden)
  }

  const doctor = run(cwd, 'doctor', ...flags)
  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).not.toContain(forbidden)
}

for (const profile of ['personal', 'skills-only'] as const) {
  for (const oldHost of ['codex', 'claude'] as const) {
    test(`sync and doctor skip a ${oldHost} destination under a file in ${profile} scope`, () => {
      const { cwd, root, flags } = unpinnedPathFixture(
        profile,
        'held/old',
        '.agents/skills/old',
        { oldHost, keepReviewPin: true },
      )

      const held = join(root, 'held')
      const contents = 'keep these bytes\n'
      writeFileSync(held, contents)
      expectCleanAbsent(cwd, flags, 'ENOTDIR')
      expect(readFileSync(held, 'utf8')).toBe(contents)
    })
  }
}

test.skipIf(process.platform === 'win32')(
  'sync and doctor stop on deep link chains, preserve the lock, and treat true cycles as absent',
  () => {
    const darwin = process.platform === 'darwin'

    const stopCases = darwin
      ? ([
          { hops: 36, note: systemLimitNote },
          { hops: 80, note: overLimitNote },
        ] as const)
      : ([{ hops: 80, note: systemLimitNote }] as const)

    for (const { hops, note } of stopCases) {
      const chain = markedChainFixture(hops)
      const expected = `Atlas cannot resolve skill path ${shownPath(join(chain.links, 'hop0/old'))} (ELOOP). ${note}`

      expectNamedPathStop(chain.cwd, chain.flags, expected)
      expect(readFileSync(chain.lockPath, 'utf8')).toBe(chain.lockBefore)
    }

    if (!darwin) {
      const resolved = markedChainFixture(36)

      for (const args of [['--dry-run'], []]) {
        expect(run(resolved.cwd, 'sync', ...resolved.flags, ...args).code).toBe(
          0,
        )
      }

      const lock = JSON.parse(readFileSync(resolved.lockPath, 'utf8'))

      expect(lock.skills.old.paths).toEqual([
        { requested: '.agents/skills/old', destination: 'links/hop0/old' },
      ])
    }

    // A 41-link route whose first link climbs through ".." beside a live copy.
    const climbed = markedChainFixture(40, 'hop1/../real')
    const climbedMessage = `Atlas cannot resolve skill path ${shownPath(join(climbed.links, 'hop0/old'))} (ELOOP). ${systemLimitNote}`

    expectNamedPathStop(climbed.cwd, climbed.flags, climbedMessage)
    expect(readFileSync(climbed.lockPath, 'utf8')).toBe(climbed.lockBefore)

    const removed = run(climbed.cwd, 'skill', 'remove', 'old', ...climbed.flags)
    expect(removed.code).toBe(1)
    expect(removed.stderr).toContain(climbedMessage)
    expect(readFileSync(climbed.lockPath, 'utf8')).toBe(climbed.lockBefore)

    // Revisiting a link with a different remaining path is not a loop.
    for (const hops of [34, 42]) {
      const revisit = unpinnedPathFixture(
        'skills-only',
        'links/hop0/sub/old',
        '.agents/skills/old',
        { oldHost: 'codex', keepReviewPin: true },
      )

      const links = join(revisit.root, 'links')
      mkdirSync(join(links, 'real/inner/old'), { recursive: true })
      writeFileSync(join(links, 'real/inner/old/.atlas-skill.json'), '{}\n')
      symlinkSync('../hop0/inner', join(links, 'real/sub'), 'dir')
      makeChain(links, hops, 'real')

      const lockPath = join(revisit.root, '.atlas/atlas.skills.lock.json')
      const lockBefore = readFileSync(lockPath, 'utf8')
      const message = `Atlas cannot resolve skill path ${shownPath(join(links, 'hop0/sub/old'))} (ELOOP). ${systemLimitNote}`

      expectNamedPathStop(revisit.cwd, revisit.flags, message)
      expect(readFileSync(lockPath, 'utf8')).toBe(lockBefore)
    }

    for (const kind of ['self', 'two-link', 'mid-path'] as const) {
      const destination =
        kind === 'mid-path' ? 'links/loopA/mid/old' : 'links/loopA/old'

      const cycle = unpinnedPathFixture(
        'skills-only',
        destination,
        '.agents/skills/old',
        { oldHost: 'codex', keepReviewPin: true },
      )

      const links = join(cycle.root, 'links')
      mkdirSync(links, { recursive: true })

      if (kind === 'self') {
        symlinkSync('loopA', join(links, 'loopA'), 'dir')
      } else {
        symlinkSync('loopB', join(links, 'loopA'), 'dir')
        symlinkSync('loopA', join(links, 'loopB'), 'dir')
      }

      expectCleanAbsent(cycle.cwd, cycle.flags, 'ELOOP')
    }
  },
)

test.skipIf(process.platform === 'win32')(
  'sync and doctor handle broken paths and 36-link dangling chains during active retirement in project scope',
  () => {
    const fileCase = unpinnedPathFixture(
      'project',
      'held/old',
      '.claude/skills/old',
      { oldHost: 'claude', keepReviewPin: true },
    )

    writeFileSync(join(fileCase.root, 'held'), 'keep\n')

    expectNamedPathStop(
      fileCase.cwd,
      fileCase.flags,
      `Atlas cannot resolve skill path ${shownPath(join(fileCase.root, 'held/old'))} (ENOTDIR). Check each link and folder along that path, then rerun.`,
      'ENOTDIR: not a directory',
    )

    for (const kind of ['direct', 'climbed'] as const) {
      const loopCase = unpinnedPathFixture(
        'project',
        'links/loop/old',
        '.claude/skills/old',
        { oldHost: 'claude', keepReviewPin: true },
      )

      const links = join(loopCase.root, 'links')
      mkdirSync(links, { recursive: true })

      if (kind === 'direct') {
        symlinkSync('loop', join(links, 'loop'), 'dir')
      } else {
        symlinkSync('loopB', join(links, 'loopA'), 'dir')
        symlinkSync('loopA', join(links, 'loopB'), 'dir')
        symlinkSync('loopA/../x', join(links, 'loop'), 'dir')
      }

      expectNamedPathStop(
        loopCase.cwd,
        loopCase.flags,
        `Atlas cannot resolve skill path ${shownPath(join(links, 'loop/old'))} (ELOOP). ${cycleNote}`,
        'ELOOP: too many',
      )
    }

    for (const target of ['missing', 'empty'] as const) {
      const dangling = unpinnedPathFixture(
        'project',
        'links/hop0/old',
        '.claude/skills/old',
        { oldHost: 'claude', keepReviewPin: true },
      )

      const links = join(dangling.root, 'links')
      makeChain(links, 36, target)

      if (target === 'empty') mkdirSync(join(links, 'empty'))

      expectCleanAbsent(dangling.cwd, dangling.flags, 'ELOOP')
    }
  },
)

for (const profile of ['project', 'personal', 'skills-only'] as const) {
  for (const requested of ['.claude/skills/old', '.agents/skills/old']) {
    test.skipIf(process.platform === 'win32')(
      `sync and doctor name an overlong active skill route (${requested}) in ${profile} scope`,
      () => {
        const { cwd, root, flags } = unpinnedPathFixture(
          profile,
          longDestination,
          requested,
          { oldHost: 'claude', keepReviewPin: true },
        )

        const message = `Atlas cannot resolve skill path ${shownPath(join(root, longDestination))} (ENAMETOOLONG). Check each link and folder along that path, then rerun.`
        expectNamedPathStop(cwd, flags, message, 'ENAMETOOLONG: name too long')
      },
    )
  }
}

for (const profile of ['personal', 'skills-only'] as const) {
  test.skipIf(process.platform === 'win32')(
    `sync and doctor name an overlong requested spelling during active retirement in ${profile} scope`,
    () => {
      const { cwd, root, flags } = unpinnedPathFixture(
        profile,
        'saved/old',
        '.agents/skills/old',
        { oldHost: 'claude', keepReviewPin: true },
      )

      mkdirSync(join(root, 'saved/old'), { recursive: true })
      mkdirSync(join(root, '.codex'), { recursive: true })

      if (profile === 'personal') {
        const manifestPath = join(root, '.atlas/atlas.json')
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
        manifest.hosts = ['claude', 'codex']
        writeFileSync(manifestPath, JSON.stringify(manifest))
      }

      rmSync(join(root, '.agents/skills'), { recursive: true, force: true })
      mkdirSync(join(root, '.agents'), { recursive: true })
      symlinkSync('x'.repeat(256), join(root, '.agents/skills'), 'dir')

      const message = `Atlas cannot resolve skill path ${shownPath(join(root, '.agents/skills/old'))} (ENAMETOOLONG). Check each link and folder along that path, then rerun.`
      expectNamedPathStop(cwd, flags, message, 'ENAMETOOLONG: name too long')

      const doctor = run(cwd, 'doctor', ...flags)

      expect(doctor.stdout).not.toContain(
        `Atlas cannot resolve skill path ${shownPath(join(root, '.agents/skills'))} (ENAMETOOLONG).`,
      )
    },
  )
}

test.skipIf(process.platform === 'win32')(
  'doctor warns once for an overlong host folder link when no selected skill explains it',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const flags = ['--scope', 'user', '--home', home]
    mkdirSync(join(home, '.claude'))
    success(cwd, 'init', ...flags)
    mkdirSync(join(home, '.agents'), { recursive: true })
    symlinkSync('x'.repeat(256), join(home, '.agents/skills'), 'dir')

    const doctor = run(cwd, 'doctor', ...flags)
    const message = `Atlas cannot resolve skill path ${shownPath(join(home, '.agents/skills'))} (ENAMETOOLONG). Check each link and folder along that path, then rerun.`
    expect(doctor.code).toBe(0)
    expect(doctor.stderr).toBe('')
    expect(doctor.stdout.split(message)).toHaveLength(2)
  },
)

test.skipIf(skipPermissions)(
  'sync and doctor name a locked active skill route without a personal guide',
  () => {
    const { cwd, root, flags } = unpinnedPathFixture(
      'skills-only',
      'held/old',
      '.claude/skills/old',
      { oldHost: 'claude', keepReviewPin: true },
    )

    const held = join(root, 'held')
    mkdirSync(join(held, 'old'), { recursive: true })

    withoutAccess(held, () => {
      expectNamedPathStop(cwd, flags, deniedPath(join(held, 'old')))
    })
  },
)
