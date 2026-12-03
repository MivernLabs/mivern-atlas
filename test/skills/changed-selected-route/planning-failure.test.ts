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

const { installedCopy, run } = skillsSupport

function addKiroHost(root: string, records: readonly string[]): void {
  mkdirSync(join(root, '.kiro'), { recursive: true })

  const profile = join(root, '.atlas/atlas.json')
  const config = JSON.parse(readFileSync(profile, 'utf8'))

  writeFileSync(
    profile,
    JSON.stringify({ ...config, hosts: ['claude', 'kiro'] }),
  )

  const manifest = JSON.parse(readFileSync(records[0]!, 'utf8'))
  manifest.skills['review-check'].hosts = ['claude', 'kiro']
  writeFileSync(records[0]!, JSON.stringify(manifest))
}

test('doctor matches sync when retirement planning hits a file replacing the old host folder', () => {
  const { cwd, root, flags, base, copy, records } = installedCopy('user', true)
  const agents = join(root, '.agents/skills')
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)
  rmSync(base)
  symlinkSync(empty, base, 'dir')
  renameSync(agents, join(root, 'agents-aside'))
  writeFileSync(agents, 'Keep this file.\n')

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(sync.code)
  expect(dry.code).toBe(sync.code)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).not.toContain('changed during reconciliation')

  // Windows maps a lookup below a regular file to ENOENT rather than ENOTDIR,
  // so retirement planning succeeds there.
  if (process.platform === 'win32') {
    expect(sync.code).toBe(0)

    return
  }

  expect(sync.code).toBe(1)

  const message = `Atlas cannot resolve skill path ${shownPath(copy)} (ENOTDIR). Check each link and folder along that path, then rerun.`

  expect(syncFailure(sync)).toBe(message)
  expect(syncFailure(dry)).toBe(message)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      '~/.agents/skills/review-check/SKILL.md',
      `${message}\n`,
    ),
  )

  const kiroSkills = join(root, '.kiro/skills')
  const kiroBlocker = join(kiroSkills, 'review-check')

  addKiroHost(root, records)
  mkdirSync(kiroSkills, { recursive: true })
  writeFileSync(kiroBlocker, 'Keep this file.\n')

  const blockedDoctor = run(cwd, 'doctor', ...flags)
  const blockedSync = run(cwd, 'sync', ...flags)

  expect(blockedDoctor.code).toBe(1)
  expect(blockedSync.code).toBe(1)

  const obstruction = `A file occupies the skill copy path ${shownPath(kiroBlocker)}. Move the file aside.`
  const expectedSync = `${obstruction} Then run ${syncCommand('user', root)}.`

  expect(syncFailure(blockedSync)).toBe(expectedSync)

  expect(blockedDoctor.stdout).toMatch(
    diagnosticRow('fail', '~/.kiro/skills/review-check', `${expectedSync}\n`),
  )

  expect(blockedDoctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      '~/.agents/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))} instead of the recorded copy at ${shownPath(copy)}. atlas sync stops before it plans this retirement. ${obstruction} Then run ${syncCommand('user', root)}. ${loadNote} The next atlas sync then fails here. ${message}\n`,
    ),
  )

  renameSync(kiroBlocker, join(root, 'kiro-blocker-aside'))

  const nextSync = run(cwd, 'sync', ...flags)
  const nextDoctor = run(cwd, 'doctor', ...flags)

  expect(nextSync.code).toBe(1)
  expect(nextDoctor.code).toBe(1)
  expect(syncFailure(nextSync)).toBe(message)

  expect(nextDoctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      '~/.agents/skills/review-check/SKILL.md',
      `${message}\n`,
    ),
  )
})
