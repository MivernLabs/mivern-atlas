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
} from '../../support/index.ts'
import {
  expectMatchingOverlap,
  initUserHome,
  loadNote,
  moveRouteToLockOnly,
  namedSkill,
  setProfileHosts,
  syncCommand,
} from './helpers.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, success } = skillsSupport

test('doctor fails with sync when relinking Claude to Kiro causes overlapping planned destinations', () => {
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

  const claudeCopy = join(claudeSkills, 'review-check')
  const kiroCopy = join(kiroSkills, 'review-check')

  rmSync(claudeSkills, { recursive: true })
  symlinkSync(kiroSkills, claudeSkills, 'dir')

  const { doctor } = expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: kiroCopy,
    rowFile: '~/.kiro/skills/review-check/SKILL.md',
  })

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.claude/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(kiroCopy)} instead of the recorded copy at ${shownPath(claudeCopy)}. atlas sync stops at ~/.kiro/skills/review-check/SKILL.md first. After you fix it, ${syncCommand('user', root)} drops this record. ${loadNote}\n`,
    ),
  )
})

test('doctor fails with sync when two selected host paths already resolve to one destination', () => {
  const cwd = fixture()
  const root = join(homeFixture(), 'atlas home')
  const flags = ['--scope', 'user', '--home', root]
  const agentsSkills = join(root, '.agents/skills')
  const claudeSkills = join(root, '.claude/skills')

  mkdirSync(join(root, '.codex'), { recursive: true })
  mkdirSync(join(root, '.claude'), { recursive: true })
  mkdirSync(agentsSkills, { recursive: true })
  symlinkSync(agentsSkills, claudeSkills, 'dir')
  localSkill(cwd)
  success(cwd, 'init', ...flags)
  setProfileHosts(root, ['codex', 'claude'])
  success(cwd, 'sync', ...flags)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...flags)

  const skillsFile = join(root, '.atlas/atlas.skills.json')
  const manifest = JSON.parse(readFileSync(skillsFile, 'utf8'))
  manifest.skills['review-check'].hosts = ['codex', 'claude']
  writeFileSync(skillsFile, JSON.stringify(manifest))

  expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: join(agentsSkills, 'review-check'),
    rowFile: '~/.claude/skills/review-check/SKILL.md',
  })
})

test('doctor matches sync when a selected skill is listed before a skipped skill overlapping it', () => {
  const { cwd, root, flags } = initUserHome(['claude', 'codex'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')
  success(cwd, 'skill', 'add', './alpha', '--host', 'claude', ...flags)
  success(cwd, 'skill', 'add', './beta', '--host', 'codex', ...flags)

  const nestedBeta = join(root, '.claude/skills/alpha/beta')
  renameSync(join(root, '.agents/skills/beta'), nestedBeta)
  moveRouteToLockOnly(root, 'beta', '.claude/skills/alpha/beta')
  setProfileHosts(root, ['claude'])

  const { doctor } = expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: join(root, '.claude/skills/alpha'),
    rowFile: '~/.claude/skills/alpha/SKILL.md',
  })

  expect(doctor.stdout).toContain(
    'Skipped beta: its hosts (codex) are not active on this machine.',
  )
})

test('doctor matches sync when a selected skill target sits inside a later skipped skill copy', () => {
  const { cwd, root, flags } = initUserHome(['claude', 'codex'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')
  success(cwd, 'skill', 'add', './alpha', '--host', 'claude', ...flags)
  success(cwd, 'skill', 'add', './beta', '--host', 'codex', ...flags)

  moveRouteToLockOnly(root, 'beta')
  setProfileHosts(root, ['claude'])

  const claudeSkills = join(root, '.claude/skills')
  const betaCopy = join(root, '.agents/skills/beta')
  rmSync(claudeSkills, { recursive: true })
  symlinkSync(betaCopy, claudeSkills, 'dir')

  const { doctor } = expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: join(betaCopy, 'alpha'),
    rowFile: '~/.claude/skills/alpha/SKILL.md',
  })

  expect(doctor.stdout).toContain(
    'Skipped beta: its hosts (codex) are not active on this machine.',
  )
})

test('doctor matches sync when Kiro points at an earlier skill obsolete Codex copy', () => {
  const { cwd, root, flags } = initUserHome(['codex', 'claude', 'kiro'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')
  success(cwd, 'skill', 'add', './alpha', '--host', 'codex', ...flags)
  success(cwd, 'skill', 'add', './beta', '--host', 'kiro', ...flags)

  const skillsFile = join(root, '.atlas/atlas.skills.json')
  const manifest = JSON.parse(readFileSync(skillsFile, 'utf8'))
  manifest.skills.alpha.hosts = ['claude']
  writeFileSync(skillsFile, JSON.stringify(manifest))

  const kiroSkills = join(root, '.kiro/skills')
  const obsoleteAlpha = join(root, '.agents/skills/alpha')
  rmSync(kiroSkills, { recursive: true })
  symlinkSync(obsoleteAlpha, kiroSkills, 'dir')

  expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: join(obsoleteAlpha, 'beta'),
    rowFile: '~/.kiro/skills/beta/SKILL.md',
  })
})

test('doctor matches sync when a later retiring copy overlaps an earlier Kiro target', () => {
  const { cwd, root, flags } = initUserHome(['codex', 'claude', 'kiro'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')
  success(cwd, 'skill', 'add', './alpha', '--host', 'kiro', ...flags)
  success(cwd, 'skill', 'add', './beta', '--host', 'codex', ...flags)

  const skillsFile = join(root, '.atlas/atlas.skills.json')
  const manifest = JSON.parse(readFileSync(skillsFile, 'utf8'))
  manifest.skills.beta.hosts = ['claude']
  writeFileSync(skillsFile, JSON.stringify(manifest))

  const kiroSkills = join(root, '.kiro/skills')
  const betaCopy = join(root, '.agents/skills/beta')
  rmSync(kiroSkills, { recursive: true })
  symlinkSync(betaCopy, kiroSkills, 'dir')

  expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: betaCopy,
    rowFile: '~/.agents/skills/beta/SKILL.md',
  })
})

test('doctor matches sync when two skipped lock-only routes overlap', () => {
  const { cwd, root, flags } = initUserHome(['claude', 'codex'])

  namedSkill(cwd, 'alpha')
  namedSkill(cwd, 'beta')
  success(cwd, 'skill', 'add', './alpha', '--host', 'codex', ...flags)
  success(cwd, 'skill', 'add', './beta', '--host', 'codex', ...flags)

  const nestedBeta = join(root, '.agents/skills/alpha/beta')
  renameSync(join(root, '.agents/skills/beta'), nestedBeta)
  moveRouteToLockOnly(root, 'alpha')
  moveRouteToLockOnly(root, 'beta', '.agents/skills/alpha/beta')
  setProfileHosts(root, ['claude'])

  expectMatchingOverlap({
    cwd,
    flags,
    overlapPath: nestedBeta,
    rowFile: '~/.agents/skills/beta',
  })
})
