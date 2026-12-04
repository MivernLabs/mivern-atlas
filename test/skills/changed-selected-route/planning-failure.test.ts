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
  const { cwd, root, flags, base, records } = installedCopy('user', true)
  const agents = join(root, '.agents/skills')
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)
  rmSync(base)
  symlinkSync(empty, base, 'dir')
  renameSync(agents, join(root, 'agents-aside'))
  writeFileSync(agents, 'Keep this file.\n')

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
  const command = syncCommand('user', root)
  const expectedSync = `${obstruction} Then run ${command}.`
  const location = `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))}. Atlas can no longer reach the recorded skill copy.`

  expect(syncFailure(blockedSync)).toBe(expectedSync)

  expect(blockedDoctor.stdout).toMatch(
    diagnosticRow('fail', '~/.kiro/skills/review-check', `${expectedSync}\n`),
  )

  expect(blockedDoctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/SKILL.md',
      `${location} atlas sync stops at ~/.kiro/skills/review-check first. After you fix it, ${command} drops this record. ${loadNote}\n`,
    ),
  )

  renameSync(kiroBlocker, join(root, 'kiro-blocker-aside'))

  const nextDoctor = run(cwd, 'doctor', ...flags)
  const nextDry = run(cwd, 'sync', '--dry-run', ...flags)
  const nextSync = run(cwd, 'sync', ...flags)

  expect([nextDoctor.code, nextDry.code, nextSync.code]).toEqual([0, 0, 0])

  expect(nextDry.stderr).toContain(
    'Would drop the skill install record because its recorded route changed.',
  )

  expect(nextSync.stderr).toContain(
    'Dropped the skill install record because its recorded route changed.',
  )

  expect(nextDoctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/SKILL.md',
      `${location} ${command} drops this record because its recorded route changed. ${loadNote}\n`,
    ),
  )

  expect(readFileSync(agents, 'utf8')).toBe('Keep this file.\n')
})
