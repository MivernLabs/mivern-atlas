import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { takeLock } from '../../../src/files/index.ts'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../../support/index.ts'
import { failedRows, initUserHome, syncFailure } from './helpers.ts'

const { test } = homesSupport
const { fixture, localSkill, run, success } = skillsSupport

const skillLockMessage =
  'Atlas has a skill write lock. If the install was interrupted, confirm no Atlas process is writing before removing ~/.atlas/.skill-write-lock.'

function setupClaudeKiroOverlap() {
  const { cwd, root, flags } = initUserHome(['claude', 'kiro'])
  const claudeSkills = join(root, '.claude/skills')
  const kiroSkills = join(root, '.kiro/skills')

  localSkill(cwd)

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

  rmSync(claudeSkills, { recursive: true })
  symlinkSync(kiroSkills, claudeSkills, 'dir')

  return { cwd, root, flags, kiroCopy: join(kiroSkills, 'review-check') }
}

test('doctor skips the Kiro overlap when an occupied skill write lock stops sync', () => {
  const { cwd, root, flags } = setupClaudeKiroOverlap()

  const held = takeLock(
    join(root, '.atlas/.skill-write-lock'),
    () => new Error('held'),
  )

  try {
    const sync = run(cwd, 'sync', ...flags)
    const doctor = run(cwd, 'doctor', ...flags)

    expect(sync.code).toBe(1)
    expect(doctor.code).toBe(1)
    expect(doctor.stderr).toBe('')
    expect(syncFailure(sync)).toBe(skillLockMessage)
    expect(failedRows(doctor.stdout)).toHaveLength(1)

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'fail',
        '~/.atlas/.skill-write-lock',
        `${skillLockMessage}\n`,
      ),
    )

    expect(doctor.stdout).not.toContain('Multiple planned destinations overlap')
    expect(doctor.stdout).not.toMatch(/✗ ~\/\.kiro\/skills\/review-check/)
  } finally {
    held.release()
  }
})

test('doctor checks the skill write lock before planning overlapping guidance destinations', () => {
  const { cwd, root, flags } = initUserHome(['claude', 'kiro'])
  const claudeGuidance = join(root, '.claude/CLAUDE.md')
  const kiroGuidance = join(root, '.kiro/steering/AGENTS.md')

  rmSync(kiroGuidance)
  symlinkSync(claudeGuidance, kiroGuidance)

  const held = takeLock(
    join(root, '.atlas/.skill-write-lock'),
    () => new Error('held'),
  )

  try {
    const sync = run(cwd, 'sync', ...flags)
    const doctor = run(cwd, 'doctor', ...flags)

    expect(sync.code).toBe(1)
    expect(doctor.code).toBe(1)
    expect(doctor.stderr).toBe('')
    expect(syncFailure(sync)).toBe(skillLockMessage)
    expect(failedRows(doctor.stdout)).toHaveLength(1)

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'fail',
        '~/.atlas/.skill-write-lock',
        `${skillLockMessage}\n`,
      ),
    )

    expect(doctor.stdout).not.toContain('Multiple planned destinations overlap')
  } finally {
    held.release()
  }

  const unblockedSync = run(cwd, 'sync', ...flags)
  const unblockedDoctor = run(cwd, 'doctor', ...flags)

  expect(unblockedSync.code).toBe(1)
  expect(unblockedDoctor.code).toBe(1)

  const overlap = syncFailure(unblockedSync)
  expect(overlap).toContain('Multiple planned destinations overlap')
  expect(failedRows(unblockedDoctor.stdout)).toHaveLength(1)

  expect(unblockedDoctor.stdout).toMatch(
    diagnosticRow('fail', '~/.kiro/steering/AGENTS.md', `${overlap}\n`),
  )
})

test('doctor skips the Kiro overlap when a Claude guidance link stops guidance planning', () => {
  const { cwd, root, flags, kiroCopy } = setupClaudeKiroOverlap()
  const claudeGuidance = join(root, '.claude/CLAUDE.md')
  const targetInSkill = join(kiroCopy, 'SKILL.md')

  rmSync(claudeGuidance)
  symlinkSync(targetInSkill, claudeGuidance)

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)

  expect(message).toBe(
    `Destination ${shownPath(claudeGuidance)} -> ${shownPath(targetInSkill)} overlaps skill path ${shownPath(kiroCopy)}. Give the host file its own path outside skill folders.`,
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', '~/.claude/CLAUDE.md', `${message}\n`),
  )

  expect(doctor.stdout).not.toContain('Multiple planned destinations overlap')
  expect(doctor.stdout).not.toMatch(/✗ ~\/\.kiro\/skills\/review-check/)
})

test('doctor fails with sync on malformed scope ownership records and keeps skill planning gated', () => {
  const cwd = fixture()
  localSkill(cwd)
  mkdirSync(join(cwd, 'packages/web'), { recursive: true })
  success(cwd, 'init')
  success(cwd, 'add', 'core', '--path', 'packages/web')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  rmSync(join(cwd, 'review-check'), { recursive: true })
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })
  writeFileSync(join(cwd, '.atlas/scope-installs.json'), '{bad json')

  const sync = run(cwd, 'sync')
  const dry = run(cwd, 'sync', '--dry-run')
  const doctor = run(cwd, 'doctor')

  const expected =
    'Invalid scope ownership records in .atlas/scope-installs.json.'

  expect(sync.code).toBe(1)
  expect(dry.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(syncFailure(sync)).toBe(expected)
  expect(syncFailure(dry)).toBe(expected)
  expect(failedRows(doctor.stdout)).toHaveLength(1)

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', '.atlas/scope-installs.json', `${expected}\n`),
  )

  expect(doctor.stdout).not.toContain('Skill "review-check" did not sync.')
})

test('doctor reports a directory at .atlas/scope-installs.json on its own row and keeps skill planning gated', () => {
  const cwd = fixture()
  localSkill(cwd)
  mkdirSync(join(cwd, 'packages/web'), { recursive: true })
  success(cwd, 'init')
  success(cwd, 'add', 'core', '--path', 'packages/web')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  rmSync(join(cwd, 'review-check'), { recursive: true })
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })
  rmSync(join(cwd, '.atlas/scope-installs.json'))
  mkdirSync(join(cwd, '.atlas/scope-installs.json'))

  const sync = run(cwd, 'sync')
  const dry = run(cwd, 'sync', '--dry-run')
  const doctor = run(cwd, 'doctor')

  const expected = 'Expected a regular file at .atlas/scope-installs.json.'

  expect(sync.code).toBe(1)
  expect(dry.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(syncFailure(sync)).toBe(expected)
  expect(syncFailure(dry)).toBe(expected)
  expect(failedRows(doctor.stdout)).toHaveLength(1)

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', '.atlas/scope-installs.json', `${expected}\n`),
  )

  expect(doctor.stdout).not.toContain('Skill "review-check" did not sync.')
})

test('doctor stops at the guidance write lock when both write locks are held', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  const guidanceLock = takeLock(
    join(cwd, '.atlas/.write-lock'),
    () => new Error('held'),
  )

  const skillLock = takeLock(
    join(cwd, '.atlas/.skill-write-lock'),
    () => new Error('held'),
  )

  try {
    const sync = run(cwd, 'sync')
    const doctor = run(cwd, 'doctor')

    expect(sync.code).toBe(1)
    expect(doctor.code).toBe(1)
    expect(doctor.stderr).toBe('')

    const message = syncFailure(sync)
    expect(message).toBe('Atlas has a write lock.')
    expect(failedRows(doctor.stdout)).toHaveLength(1)

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'fail',
        '.atlas/.write-lock',
        'Atlas has a write lock. Another Atlas command may still be writing, or an earlier run was interrupted. Wait for the other command to finish. If no Atlas command is running, remove .atlas/.write-lock and rerun your command.\n',
      ),
    )

    expect(doctor.stdout).not.toContain('.skill-write-lock')
  } finally {
    skillLock.release()
    guidanceLock.release()
  }
})

test('doctor reports a malformed project atlas.json before checking a held write lock', () => {
  const cwd = fixture()
  success(cwd, 'init')
  writeFileSync(join(cwd, 'atlas.json'), '{bad json')

  const held = takeLock(
    join(cwd, '.atlas/.write-lock'),
    () => new Error('held'),
  )

  try {
    const sync = run(cwd, 'sync')
    const doctor = run(cwd, 'doctor')

    expect(sync.code).toBe(1)
    expect(doctor.code).toBe(1)
    expect(doctor.stderr).toBe('')

    const message = syncFailure(sync)
    expect(message).toContain('atlas.json is not valid JSON.')
    expect(failedRows(doctor.stdout)).toHaveLength(1)

    expect(doctor.stdout).toMatch(
      diagnosticRow('fail', 'atlas.json', `${message}\n`),
    )

    expect(doctor.stdout).not.toContain('.write-lock')
  } finally {
    held.release()
  }
})
