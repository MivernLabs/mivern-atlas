import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, relative } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../../support/index.ts'
import { loadNote, syncCommand, syncFailure } from './helpers.ts'

const { test } = homesSupport

const { installedCopy, run, success } = skillsSupport

function setUserHosts(
  cwd: string,
  root: string,
  flags: string[],
  records: readonly string[],
  profileHosts: string[],
  skillHosts: string[],
): void {
  if (profileHosts.includes('codex'))
    mkdirSync(join(root, '.codex'), { recursive: true })

  const profile = join(root, '.atlas/atlas.json')
  const config = JSON.parse(readFileSync(profile, 'utf8'))

  writeFileSync(profile, JSON.stringify({ ...config, hosts: profileHosts }))
  success(cwd, 'sync', ...flags)

  const manifest = JSON.parse(readFileSync(records[0]!, 'utf8'))
  manifest.skills['review-check'].hosts = skillHosts
  writeFileSync(records[0]!, JSON.stringify(manifest))
}

test('doctor succeeds with sync when another selected host keeps a clean shared copy', () => {
  const { cwd, root, flags, base, copy, records } = installedCopy('user', true)
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)

  setUserHosts(
    cwd,
    root,
    flags,
    records,
    ['claude', 'codex'],
    ['claude', 'codex'],
  )

  rmSync(base)
  symlinkSync(empty, base, 'dir')

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.stdout).not.toContain('drops this record')
  expect(sync.code).toBe(0)
  expect(sync.stderr).toBe('')
  expect(sync.stdout).toContain(`current: ~/${shownPath(relative(root, copy))}`)
  expect(existsSync(join(empty, 'review-check/SKILL.md'))).toBe(true)
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
})

test('doctor fails with sync when another selected host owns a shared copy with local edits', () => {
  const { cwd, root, flags, base, copy, records } = installedCopy('user', true)
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)

  setUserHosts(
    cwd,
    root,
    flags,
    records,
    ['claude', 'codex'],
    ['claude', 'codex'],
  )

  writeFileSync(join(copy, 'notes.md'), 'Local work.\n')
  rmSync(base)
  symlinkSync(empty, base, 'dir')

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)
  expect(message).toContain('has local edits')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      '~/.agents/skills/review-check/SKILL.md',
      `${message}\n`,
    ),
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')
})

test('doctor succeeds with sync when an unselected linked host moves away from a shared copy', () => {
  const { cwd, root, flags, base, copy, records } = installedCopy('user', true)
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)
  setUserHosts(cwd, root, flags, records, ['claude', 'codex'], ['codex'])
  rmSync(base)
  symlinkSync(empty, base, 'dir')

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.stdout).not.toContain('drops this record')
  expect(sync.code).toBe(0)
  expect(sync.stderr).toBe('')
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
})

test('doctor warns that sync reinstalls a missing shared copy after the old host link moves away', () => {
  const { cwd, root, flags, base, copy, records } = installedCopy('user', true)
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)
  setUserHosts(cwd, root, flags, records, ['claude', 'codex'], ['codex'])
  rmSync(base)
  symlinkSync(empty, base, 'dir')
  rmSync(copy, { recursive: true })

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')
  expect(dry.code).toBe(0)
  expect(sync.code).toBe(0)
  expect(sync.stderr).toBe('')
  expect(sync.stdout).toContain(`install: ~/${shownPath(relative(root, copy))}`)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/SKILL.md',
      `Skill "review-check" is missing from ${shownPath(copy)}. ${syncCommand('user', root)} reinstalls it there. ${loadNote}\n`,
    ),
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  expect(success(cwd, 'doctor', ...flags).code).toBe(0)
})
