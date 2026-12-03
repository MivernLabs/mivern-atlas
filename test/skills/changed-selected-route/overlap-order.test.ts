import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../../support/index.ts'
import {
  expectMatchingOverlap,
  initUserHome,
  moveRouteToLockOnly,
  namedSkill,
  setProfileHosts,
  syncFailure,
} from './helpers.ts'

const { test } = homesSupport

const { interrupt, run, success } = skillsSupport

test('doctor matches sync when a selected target sits inside an unselected interrupted publication', () => {
  const { cwd, root, flags } = initUserHome(['codex', 'kiro'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./alpha", { scope: "user", home: ${JSON.stringify(root)}, hosts: ["codex"] }, undefined, { exchange: () => false, rename(from, to) { require("node:fs").renameSync(from, to); if (require("node:path").basename(from) === "staged") process.exit(75); } })`,
    root,
  )

  success(cwd, 'skill', 'add', './beta', '--host', 'kiro', ...flags)

  const publishedAlpha = join(root, '.agents/skills/alpha')
  const kiroSkills = join(root, '.kiro/skills')
  rmSync(kiroSkills, { recursive: true })
  symlinkSync(publishedAlpha, kiroSkills, 'dir')

  expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: publishedAlpha,
    rowFile: '~/.agents/skills/alpha',
  })
})

test('doctor does not report an overlap from a skipped skill whose invalid route stops load first', () => {
  const { cwd, root, flags } = initUserHome(['claude', 'codex'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')
  success(cwd, 'skill', 'add', './alpha', '--host', 'claude', ...flags)
  success(cwd, 'skill', 'add', './beta', '--host', 'codex', ...flags)

  moveRouteToLockOnly(root, 'beta')

  const lockPath = join(root, '.atlas/atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))

  lock.skills.beta.paths.push({
    requested: '.agents/other/beta',
    destination: '.agents/other/beta',
  })

  writeFileSync(lockPath, JSON.stringify(lock))
  setProfileHosts(root, ['claude'])

  const claudeSkills = join(root, '.claude/skills')
  const betaCopy = join(root, '.agents/skills/beta')
  rmSync(claudeSkills, { recursive: true })
  symlinkSync(betaCopy, claudeSkills, 'dir')

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)
  expect(message).toContain('Invalid recorded path for skill "beta"')
  expect(doctor.stdout).toContain('Invalid recorded path for skill "beta"')
  expect(doctor.stdout).not.toContain('Multiple planned destinations overlap')
})

test('doctor does not report a later skill overlap when an earlier skill stops sync on local edits', () => {
  const { cwd, root, flags } = initUserHome(['claude', 'codex', 'kiro'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')
  success(cwd, 'skill', 'add', './alpha', '--host', 'claude', ...flags)
  success(cwd, 'skill', 'add', './beta', '--host', 'codex', ...flags)

  writeFileSync(join(root, '.claude/skills/alpha/notes.md'), 'Local edit.\n')

  const kiroSkills = join(root, '.kiro/skills')
  rmSync(kiroSkills, { recursive: true, force: true })
  symlinkSync(join(root, '.agents/skills'), kiroSkills, 'dir')

  const skillsFile = join(root, '.atlas/atlas.skills.json')
  const manifest = JSON.parse(readFileSync(skillsFile, 'utf8'))
  manifest.skills.beta.hosts = ['codex', 'kiro']
  writeFileSync(skillsFile, JSON.stringify(manifest))

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)
  expect(message).toContain('has local edits')
  expect(doctor.stdout).toContain('has local edits')
  expect(doctor.stdout).not.toContain('Multiple planned destinations overlap')
})
