import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { takeLock } from '../../../src/files/index.ts'
import {
  diagnosticRow,
  homesSupport,
  skillsSupport,
} from '../../support/index.ts'
import {
  failedRows,
  namedSkill,
  syncFailure,
  targetFixture,
} from './helpers.ts'

const { test } = homesSupport
const { run, success } = skillsSupport
const skillLock = 'atlas.skills.lock.json'
const guidance = 'AGENTS.md'
const blocked = '.agents/skills/blocked-skill'

function install(cwd: string, name: string) {
  namedSkill(cwd, name)
  success(cwd, 'skill', 'add', `./${name}`, '--host', 'codex')
}

function blockTarget(cwd: string) {
  install(cwd, 'blocked-skill')
  renameSync(join(cwd, blocked), join(cwd, 'copy-aside'))
  mkdirSync(join(cwd, blocked))
}

function editGuidance(cwd: string) {
  const file = join(cwd, guidance)
  const original = readFileSync(file, 'utf8')

  writeFileSync(
    file,
    original.replace('<!-- atlas:end -->', 'Local edit\n<!-- atlas:end -->'),
  )
}

function expectFirstStop(cwd: string, file: string, dryRun = true) {
  const sync = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')
  const message = syncFailure(sync)

  expect([sync.code, doctor.code]).toEqual([1, 1])
  expect(failedRows(doctor.stdout)).toEqual([expect.stringContaining(message)])
  expect(doctor.stdout).toMatch(diagnosticRow('fail', file, message))

  if (dryRun) expect(syncFailure(run(cwd, 'sync', '--dry-run'))).toBe(message)

  return doctor.stdout
}

function deferred(file: string, earlier: string) {
  return diagnosticRow(
    'warn',
    file,
    `atlas sync stops at ${earlier} first. After you fix it, atlas sync stops here.`,
  )
}

test('doctor defers a blocked target and a missing skill pin behind an invalid guidance lock', () => {
  const { cwd } = targetFixture('project')
  blockTarget(cwd)
  install(cwd, 'unpinned-skill')

  const pins = join(cwd, skillLock)
  const state = JSON.parse(readFileSync(pins, 'utf8'))
  delete state.skills['unpinned-skill']
  writeFileSync(pins, JSON.stringify(state))

  const lockFile = 'atlas.lock.json'
  const path = join(cwd, lockFile)
  const original = readFileSync(path, 'utf8')
  writeFileSync(path, '{')

  const output = expectFirstStop(cwd, lockFile)
  // Sync loads skills, so it reaches the missing pin before the target.
  expect(output).toMatch(deferred(skillLock, lockFile))
  expect(output).toMatch(deferred(`${blocked}/SKILL.md`, skillLock))

  writeFileSync(path, original)
  expectFirstStop(cwd, skillLock)
})

test('doctor defers a blocked target behind an unavailable scoped pack', () => {
  const { cwd } = targetFixture('project')
  blockTarget(cwd)
  const folder = 'packages/web'
  mkdirSync(join(cwd, folder), { recursive: true })
  const path = join(cwd, 'atlas.json')
  const original = readFileSync(path, 'utf8')
  const manifest = JSON.parse(original)
  manifest.scopes = { [folder]: { packs: { 'unavailable-pack': '1.0.0' } } }
  writeFileSync(path, JSON.stringify(manifest))

  // Sync rewrites stale guidance and ignores a missing CLAUDE.md import, so
  // those lines keep their own advice.
  const sync = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')
  const message = syncFailure(sync)

  expect([sync.code, doctor.code]).toEqual([1, 1])
  expect(doctor.stdout).toMatch(diagnosticRow('fail', folder, message))
  expect(doctor.stdout).toMatch(deferred(`${blocked}/SKILL.md`, folder))

  expect(failedRows(doctor.stdout).slice(1)).toEqual([
    expect.stringContaining('Add @AGENTS.md to packages/web/CLAUDE.md'),
    expect.stringContaining('Generated guidance is missing or stale.'),
  ])

  writeFileSync(path, original)
  expectFirstStop(cwd, `${blocked}/SKILL.md`)
})

test('doctor reports an unavailable root pack before an unavailable scoped pack', () => {
  const { cwd } = targetFixture('project')
  const folder = 'packages/web'
  mkdirSync(join(cwd, folder), { recursive: true })
  const path = join(cwd, 'atlas.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.packs = { ...manifest.packs, 'unavailable-root': '1.0.0' }
  manifest.scopes = { [folder]: { packs: { 'unavailable-pack': '1.0.0' } } }
  writeFileSync(path, JSON.stringify(manifest))

  const sync = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')
  const message = syncFailure(sync)

  expect([sync.code, doctor.code]).toEqual([1, 1])
  expect(message).toContain('unavailable-root')
  expect(doctor.stdout).toMatch(diagnosticRow('fail', 'atlas.json', message))
  expect(doctor.stdout).toMatch(deferred(folder, 'atlas.json'))
})

for (const later of ['.atlas/.write-lock', guidance]) {
  test(`doctor reports an empty skill lock before ${later}`, () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    const pins = join(cwd, skillLock)
    const original = readFileSync(pins, 'utf8')
    writeFileSync(pins, '')

    const held =
      later === guidance
        ? undefined
        : takeLock(join(cwd, later), () => new Error('held'))

    if (!held) editGuidance(cwd)

    try {
      const output = expectFirstStop(cwd, skillLock)
      expect(output).toMatch(deferred(later, skillLock))

      writeFileSync(pins, original)
      expectFirstStop(cwd, later, !held)
    } finally {
      held?.release()
    }
  })
}

test('doctor reports a bad recorded route before edited guidance', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  const path = join(cwd, '.atlas/skill-installs.json')
  const original = readFileSync(path, 'utf8')
  const records = JSON.parse(original)
  const route = '.agents/skills/wrong-name'
  records.skills['review-check'][0].requested = route
  writeFileSync(path, JSON.stringify(records))
  editGuidance(cwd)

  const output = expectFirstStop(cwd, route)
  expect(output).toMatch(deferred(guidance, route))

  writeFileSync(path, original)
  expectFirstStop(cwd, guidance)
})
