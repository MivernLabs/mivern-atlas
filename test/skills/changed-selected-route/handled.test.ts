import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  linkDeleteCommand,
  shownPath,
  skillsSupport,
} from '../../support/index.ts'
import { loadNote, syncCommand } from './helpers.ts'

const { test } = homesSupport

const { installedCopy, instructions, run, success } = skillsSupport

function expectHandledChangedRoute(options: {
  cwd: string
  root: string
  scope: 'user' | 'project'
  flags: string[]
  rowFile: string
  liveCopy: string
  recordedCopy?: string
  replacementLink?: string
  linkAdvice?: string
}): void {
  const {
    cwd,
    root,
    scope,
    flags,
    rowFile,
    liveCopy,
    recordedCopy,
    replacementLink,
    linkAdvice = '',
  } = options

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')
  expect(dry.code).toBe(0)
  expect(sync.code).toBe(0)

  const location =
    recordedCopy === undefined
      ? 'Atlas can no longer reach the recorded skill copy.'
      : `Atlas found the recorded copy at ${shownPath(realpathSync(recordedCopy))}.`

  const link =
    replacementLink === undefined
      ? ''
      : ` A link occupies the recorded path ${shownPath(replacementLink)}.`

  const expectedSyncWarning = `the skill install record because its recorded route changed. ${location}${link}${linkAdvice}`

  expect(dry.stderr).toContain(`Would drop ${expectedSyncWarning}`)
  expect(sync.stderr).toContain(`Dropped ${expectedSyncWarning}`)

  const expectedDoctor = `The selected host path for skill "review-check" now resolves to ${shownPath(liveCopy)}. ${location}${link} ${syncCommand(scope, root)} drops this record because its recorded route changed. ${loadNote}${linkAdvice}\n`

  expect(doctor.stdout).toMatch(diagnosticRow('warn', rowFile, expectedDoctor))
  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(existsSync(join(liveCopy, 'SKILL.md'))).toBe(true)
}

test.each(['plain', 'linked'] as const)(
  'doctor warns with sync advice in user scope when a %s host folder relinks to an empty folder',
  (layout) => {
    const { cwd, root, flags, base, copy } = installedCopy(
      'user',
      layout === 'linked',
    )

    const empty = join(root, 'empty-skills')
    mkdirSync(empty)

    if (layout === 'linked') rmSync(base)
    else renameSync(base, join(root, 'skills-aside'))

    symlinkSync(empty, base, 'dir')

    const rowFile =
      layout === 'linked'
        ? '~/.agents/skills/review-check/SKILL.md'
        : '~/.claude/skills/review-check/SKILL.md'

    expectHandledChangedRoute({
      cwd,
      root,
      scope: 'user',
      flags,
      rowFile,
      liveCopy: join(empty, 'review-check'),
      ...(layout === 'linked' ? { recordedCopy: copy } : {}),
    })

    if (layout === 'linked')
      expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  },
)

test('doctor emits one warning when a linked user host folder moves away from another host folder', () => {
  const { cwd, root, flags, base, copy } = installedCopy('user', true)
  const empty = join(root, 'empty-skills')
  mkdirSync(empty)
  rmSync(base)
  symlinkSync(empty, base, 'dir')

  const doctor = run(cwd, 'doctor', ...flags)

  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).not.toContain('changed during reconciliation')

  expect(doctor.stdout).not.toContain(
    '.agents/skills/review-check/.atlas-skill.json',
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))}. Atlas found the recorded copy at ${shownPath(realpathSync(copy))}. ${syncCommand('user', root)} drops this record because its recorded route changed. ${loadNote}\n`,
    ),
  )
})

test('doctor emits one warning when the old recorded host folder was moved and linked back', () => {
  const { cwd, root, flags, base } = installedCopy('user', true)
  const agents = join(root, '.agents/skills')
  const moved = join(root, 'moved-agents')
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')
  rmSync(base)
  symlinkSync(empty, base, 'dir')

  const doctor = run(cwd, 'doctor', ...flags)

  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.stdout).not.toContain('.atlas-skill.json')

  expectHandledChangedRoute({
    cwd,
    root,
    scope: 'user',
    flags,
    rowFile: '~/.agents/skills/review-check/SKILL.md',
    liveCopy: join(empty, 'review-check'),
    recordedCopy: join(moved, 'review-check'),
  })
})

test.each([
  ['a managed', false],
  ['an adoptable', true],
] as const)(
  'doctor warns with sync advice when a user host folder relinks to a healthy folder with %s copy',
  (_, adoptable) => {
    const { cwd, root, flags, base, copy } = installedCopy('user', true)
    const healthy = join(root, 'healthy-skills')
    const healthyCopy = join(healthy, 'review-check')

    mkdirSync(healthy)
    cpSync(copy, healthyCopy, { recursive: true })

    if (adoptable) rmSync(join(healthyCopy, '.atlas-skill.json'))

    rmSync(base)
    symlinkSync(healthy, base, 'dir')

    expectHandledChangedRoute({
      cwd,
      root,
      scope: 'user',
      flags,
      rowFile: '~/.agents/skills/review-check/SKILL.md',
      liveCopy: healthyCopy,
      recordedCopy: copy,
    })
  },
)

test('doctor warns with sync advice when the recorded link and source folder were removed', () => {
  const { cwd, root, flags, base } = installedCopy('user', true)

  rmSync(base)
  rmSync(join(root, '.agents/skills'), { recursive: true })
  rmSync(join(cwd, 'review-check'), { recursive: true })

  expectHandledChangedRoute({
    cwd,
    root,
    scope: 'user',
    flags,
    rowFile: '~/.agents/skills/review-check/SKILL.md',
    liveCopy: join(base, 'review-check'),
  })

  expect(run(cwd, 'doctor', ...flags).code).toBe(0)
})

test('doctor warns with sync advice in project scope when a selected route changed', () => {
  const { cwd, root, flags, base, records } = installedCopy('project')
  const legacyDir = join(root, 'legacy-skills')
  const legacyCopy = join(legacyDir, 'review-check')
  const mine = join(root, 'mine')

  mkdirSync(legacyDir)
  mkdirSync(mine)
  writeFileSync(join(mine, 'SKILL.md'), `${instructions}Mine.\n`)
  symlinkSync(mine, legacyCopy, 'dir')

  const lockPath = records[1]!
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))

  lock.skills['review-check'].paths[0].destination =
    'legacy-skills/review-check'

  writeFileSync(lockPath, JSON.stringify(lock))

  const installsPath = records[2]!
  const installs = JSON.parse(readFileSync(installsPath, 'utf8'))
  installs.skills['review-check'][0].destination = 'legacy-skills/review-check'
  writeFileSync(installsPath, JSON.stringify(installs))

  const liveCopy = join(base, 'review-check')
  rmSync(liveCopy, { recursive: true })

  expectHandledChangedRoute({
    cwd,
    root,
    scope: 'project',
    flags,
    rowFile: 'legacy-skills/review-check/SKILL.md',
    liveCopy,
    replacementLink: legacyCopy,
    linkAdvice: `\nTo delete the link, run:\n  ${linkDeleteCommand(legacyCopy)}`,
  })

  expect(readFileSync(join(mine, 'SKILL.md'), 'utf8')).toContain('Mine.')
  expect(success(cwd, 'doctor', ...flags).code).toBe(0)
})
