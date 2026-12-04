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
import { loadNote, syncCommand, syncFailure } from './helpers.ts'

const { test } = homesSupport

const { installedCopy, instructions, run, success } = skillsSupport

function addUserHost(
  root: string,
  records: readonly string[],
  host: 'codex' | 'kiro',
): void {
  mkdirSync(join(root, host === 'codex' ? '.codex' : '.kiro'), {
    recursive: true,
  })

  const profile = join(root, '.atlas/atlas.json')
  const config = JSON.parse(readFileSync(profile, 'utf8'))

  writeFileSync(profile, JSON.stringify({ ...config, hosts: ['claude', host] }))

  const manifest = JSON.parse(readFileSync(records[0]!, 'utf8'))
  manifest.skills['review-check'].hosts = ['claude', host]
  writeFileSync(records[0]!, JSON.stringify(manifest))
}

test('doctor fails when a changed user route lands on a blocked copy and warns once unblocked', () => {
  const { cwd, root, flags, base, copy } = installedCopy('user', true)
  const target = join(root, 'other-skills')
  const blocked = join(target, 'review-check')

  mkdirSync(blocked, { recursive: true })
  writeFileSync(join(blocked, 'SKILL.md'), `${instructions}Authored.\n`)
  rmSync(base)
  symlinkSync(target, base, 'dir')

  const blockedDoctor = run(cwd, 'doctor', ...flags)
  const blockedSync = run(cwd, 'sync', ...flags)

  expect(blockedDoctor.code).toBe(1)
  expect(blockedSync.code).toBe(1)

  const failure = syncFailure(blockedSync)

  expect(failure).toBe(
    `Skill "review-check" did not sync. An unmanaged skill exists at "${shownPath(blocked)}". Move it aside before installing with Atlas.`,
  )

  expect(blockedDoctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      '~/.agents/skills/review-check/SKILL.md',
      `${failure}\n`,
    ),
  )

  expect(blockedDoctor.stdout).not.toContain('changed during reconciliation')

  renameSync(blocked, join(root, 'blocked-aside'))

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(0)
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Left recorded skill copy at ${shownPath(copy)} because its recorded route changed.`,
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(blocked)} instead of the recorded copy at ${shownPath(copy)}. ${syncCommand('user', root)} drops this record and leaves what is at that path because its recorded route changed. ${loadNote}\n`,
    ),
  )
})

test('doctor warns that sync stops before dropping a changed selected route when another host is blocked', () => {
  const { cwd, root, flags, base, copy, records } = installedCopy('user')
  const empty = join(root, 'empty-skills')
  const blockerDir = join(root, '.agents/skills')
  const blocker = join(blockerDir, 'review-check')

  addUserHost(root, records, 'codex')
  mkdirSync(empty)
  renameSync(base, join(root, 'skills-aside'))
  symlinkSync(empty, base, 'dir')
  mkdirSync(blockerDir, { recursive: true })
  writeFileSync(blocker, 'Keep this file.\n')

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(sync.code).toBe(1)

  const obstruction = `A file occupies the skill copy path ${shownPath(blocker)}. Move the file aside.`
  const expectedSync = `${obstruction} Then run ${syncCommand('user', root)}.`

  expect(syncFailure(sync)).toBe(expectedSync)

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', '~/.agents/skills/review-check', `${expectedSync}\n`),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.claude/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))} instead of the recorded copy at ${shownPath(copy)}. atlas sync stops at ~/.agents/skills/review-check first. After you fix it, ${syncCommand('user', root)} drops this record. ${loadNote}\n`,
    ),
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')
})

test('doctor matches sync on blocked changed routes in project scope and warns once unblocked', () => {
  const { cwd, root, flags, base, records } = installedCopy('project')
  const legacyDir = join(root, 'legacy-skills')
  const legacyCopy = join(legacyDir, 'review-check')

  mkdirSync(legacyDir)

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

  const empty = join(root, 'empty-skills')
  mkdirSync(empty)
  renameSync(base, join(root, 'skills-aside'))
  symlinkSync(empty, base, 'dir')

  const linkedDoctor = run(cwd, 'doctor', ...flags)
  const linkedSync = run(cwd, 'sync', ...flags)

  expect(linkedDoctor.code).toBe(1)
  expect(linkedSync.code).toBe(1)

  const linkFailure = syncFailure(linkedSync)

  expect(linkFailure).toContain('is a symlink')

  expect(linkedDoctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      'legacy-skills/review-check/SKILL.md',
      `${linkFailure}\n`,
    ),
  )

  expect(linkedDoctor.stdout).not.toContain('changed during reconciliation')

  rmSync(base)
  renameSync(join(root, 'skills-aside'), base)

  writeFileSync(liveCopy, 'Keep this file.\n')

  const blockedDoctor = run(cwd, 'doctor', ...flags)
  const blockedSync = run(cwd, 'sync', ...flags)

  expect(blockedDoctor.code).toBe(1)
  expect(blockedSync.code).toBe(1)

  const fileFailure = syncFailure(blockedSync)

  expect(blockedDoctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      'legacy-skills/review-check/SKILL.md',
      `${fileFailure}\n`,
    ),
  )

  expect(blockedDoctor.stdout).not.toContain('changed during reconciliation')

  renameSync(liveCopy, join(root, 'blocker-aside'))

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(0)
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Left recorded skill copy at ${shownPath(legacyCopy)} because its recorded route changed.`,
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      'legacy-skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(liveCopy)} instead of the recorded copy at ${shownPath(legacyCopy)}. atlas sync drops this record and leaves what is at that path because its recorded route changed. ${loadNote}\n`,
    ),
  )

  expect(success(cwd, 'doctor', ...flags).code).toBe(0)
})
