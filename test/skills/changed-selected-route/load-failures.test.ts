import {
  mkdirSync,
  readFileSync,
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
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../../support/index.ts'
import { unpinnedCatalog } from '../../support/unpinned-catalog.ts'
import {
  expectMatchingOverlap,
  failedRows,
  initUserHome,
  loadNote,
  namedSkill,
  setupCatalogSkill,
  syncCommand,
  syncFailure,
} from './helpers.ts'

const { test } = homesSupport
const { fixture, instructions, localSkill, run, success } = skillsSupport

const skipAccess = process.getuid?.() === 0

test('doctor fails on a removed skill source ahead of a Claude-to-Kiro overlap and reports the overlap once restored', () => {
  const { cwd, root, flags } = initUserHome(['claude', 'kiro'])
  const claudeSkills = join(root, '.claude/skills')
  const kiroSkills = join(root, '.kiro/skills')

  localSkill(cwd)
  namedSkill(cwd, 'gone-one')

  success(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'claude',
    '--host',
    'kiro',
    ...flags,
  )

  success(cwd, 'skill', 'add', './gone-one', '--host', 'claude', ...flags)

  const claudeCopy = join(claudeSkills, 'review-check')
  const kiroCopy = join(kiroSkills, 'review-check')

  rmSync(claudeSkills, { recursive: true })
  symlinkSync(kiroSkills, claudeSkills, 'dir')

  const goneSource = join(cwd, 'gone-one')
  const aside = join(cwd, 'gone-one-aside')
  renameSync(goneSource, aside)
  rmSync(join(root, '.atlas/skill-cache'), { recursive: true })

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)
  expect(message).toContain('Skill "gone-one" did not sync.')
  expect(failedRows(doctor.stdout)).toHaveLength(1)
  expect(doctor.stdout).not.toContain('fix that record')

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', '~/.atlas/atlas.skills.json', `${message}\n`),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.claude/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(kiroCopy)} instead of the recorded copy at ${shownPath(claudeCopy)}. atlas sync stops at ~/.atlas/atlas.skills.json first. After you fix it, ${syncCommand('user', root)} drops this record and leaves what is at that path because its recorded route changed. ${loadNote}\n`,
    ),
  )

  expect(doctor.stdout).not.toContain('Multiple planned destinations overlap')

  renameSync(aside, goneSource)

  const restored = expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: kiroCopy,
    rowFile: '~/.kiro/skills/review-check/SKILL.md',
  })

  expect(failedRows(restored.doctor.stdout)).toHaveLength(1)
})

test('doctor fails only the missing lock row ahead of another skill unmanaged target and fails the target once restored', () => {
  const cwd = fixture()
  namedSkill(cwd, 'alpha-skill')
  namedSkill(cwd, 'beta-skill')
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './alpha-skill', '--host', 'codex')
  success(cwd, 'skill', 'add', './beta-skill', '--host', 'codex')

  const skillsPath = join(cwd, 'atlas.skills.json')
  const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
  skills.skills['beta-skill'].hosts = ['claude']
  writeFileSync(skillsPath, JSON.stringify(skills))

  const target = join(cwd, '.claude/skills/beta-skill')
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'SKILL.md'), `${instructions}Authored.\n`)

  const lockPath = join(cwd, 'atlas.skills.lock.json')
  const originalLock = readFileSync(lockPath, 'utf8')
  const brokenLock = JSON.parse(originalLock)
  delete brokenLock.skills['alpha-skill']
  writeFileSync(lockPath, JSON.stringify(brokenLock))

  const sync = run(cwd, 'sync')
  const dry = run(cwd, 'sync', '--dry-run')
  const doctor = run(cwd, 'doctor')

  const lockMessage = syncFailure(sync)
  const unmanaged = `Skill "beta-skill" did not sync. An unmanaged skill exists at "${shownPath(target)}". Move it aside before installing with Atlas.`

  expect(sync.code).toBe(1)
  expect(dry.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(syncFailure(dry)).toBe(lockMessage)

  expect(lockMessage).toContain(
    'Skill "alpha-skill" did not sync. Missing or stale lock for skill "alpha-skill".',
  )

  expect(failedRows(doctor.stdout)).toHaveLength(1)

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', 'atlas.skills.lock.json', `${lockMessage}\n`),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '.claude/skills/beta-skill/SKILL.md',
      `atlas sync stops at atlas.skills.lock.json first. After you fix it, atlas sync stops here. ${unmanaged}\n`,
    ),
  )

  writeFileSync(lockPath, originalLock)

  const restoredSync = run(cwd, 'sync')
  const restoredDoctor = run(cwd, 'doctor')

  expect(restoredSync.code).toBe(1)
  expect(restoredDoctor.code).toBe(1)
  expect(syncFailure(restoredSync)).toBe(unmanaged)
  expect(failedRows(restoredDoctor.stdout)).toHaveLength(1)

  expect(restoredDoctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      '.claude/skills/beta-skill/SKILL.md',
      `${unmanaged}\n`,
    ),
  )
})

test('doctor uses sync staged-source restore advice when an interrupted removal holds a pinned catalog', () => {
  const { cwd, notesPin } = unpinnedCatalog('afterRemove')
  const lockPath = join(cwd, 'atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  lock.skills['notes-check'] = notesPin
  writeFileSync(lockPath, JSON.stringify(lock))
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })

  const sync = run(cwd, 'sync')
  const dry = run(cwd, 'sync', '--dry-run')
  const doctor = run(cwd, 'doctor')

  expect(sync.code).toBe(1)
  expect(dry.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)
  expect(message).toContain('Skill "notes-check" did not sync.')

  expect(message).toContain(
    'An interrupted removal moved the source-holding folder to',
  )

  expect(failedRows(doctor.stdout)).toHaveLength(1)

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', 'atlas.skills.json', `${message}\n`),
  )

  expect(doctor.stdout).not.toContain('Check sources.team in atlas.json.')
})

test.skipIf(skipAccess)(
  'doctor fails with sync when an uncached local skill SKILL.md is unreadable',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })

    withoutAccess(join(source, 'SKILL.md'), () => {
      const doctor = run(cwd, 'doctor')
      const dry = run(cwd, 'sync', '--dry-run')
      const sync = run(cwd, 'sync')

      expect(dry.code).toBe(1)
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')

      const message = syncFailure(sync)

      expect(syncFailure(dry)).toBe(message)
      expect(message).toContain('Skill "review-check" did not sync.')
      expect(doctor.stdout).toContain(message)
    })
  },
)

test('doctor fails with sync when an uncached local catalog is missing', () => {
  const { cwd, root, catalog, flags } = setupCatalogSkill('project')

  rmSync(catalog, { recursive: true })
  rmSync(join(root, '.atlas/skill-cache'), { recursive: true })

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)
  expect(message).toContain('Skill "notes-check" did not sync.')
  expect(doctor.stdout).toContain(message)
})
