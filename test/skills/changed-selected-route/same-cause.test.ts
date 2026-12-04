import {
  chmodSync,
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
  skillsSupport,
} from '../../support/index.ts'
import { failedRows, syncFailure, targetFixture } from './helpers.ts'
import { badRoute, deferred, expectFirstStop, install } from './stop-order.ts'

const { test } = homesSupport
const { run } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')

function addScope(cwd: string, folder: string, packs = {}) {
  const path = join(cwd, 'atlas.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.scopes = { ...manifest.scopes, [folder]: { packs } }
  writeFileSync(path, JSON.stringify(manifest))
}

unixTest('doctor names a linked scope folder once', () => {
  const { cwd } = targetFixture('project')
  mkdirSync(join(cwd, 'packages/real'), { recursive: true })
  symlinkSync(join(cwd, 'packages/real'), join(cwd, 'packages/linked'), 'dir')
  addScope(cwd, 'packages/linked')

  const output = expectFirstStop(cwd, 'packages/linked')
  expect(output).not.toContain('.atlas/scopes/packages/linked')
  expect(output).not.toContain('stops here')
})

test('doctor defers a missing scope folder behind its unavailable pack', () => {
  const { cwd } = targetFixture('project')
  const folder = 'packages/missing'
  addScope(cwd, folder, { 'unavailable-pack': '1.0.0' })

  const output = expectFirstStop(cwd, folder)
  expect(output).toContain('unavailable-pack@1.0.0 is unavailable')

  expect(output).toMatch(
    diagnosticRow(
      'warn',
      folder,
      `atlas sync stops at ${folder} first. After you fix it, atlas sync stops here. Scope directory "${folder}" does not exist`,
    ),
  )
})

for (const second of [
  '.atlas/skill-transactions/22222222-3333-4444-5555-666666666666.json',
  '.atlas/skill-removals/22222222-3333-4444-5555-666666666666.json',
]) {
  test(`doctor defers a second stopping journal at ${second}`, () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')

    const journals = [
      '.atlas/skill-transactions/11111111-2222-3333-4444-555555555555.json',
      second,
    ]

    for (const journal of journals) {
      mkdirSync(join(cwd, journal, '..'), { recursive: true })
      writeFileSync(join(cwd, journal), '{')
    }

    // Sync stops on the first record its folder listing returns.
    const message = syncFailure(run(cwd, 'sync'))

    const [first, later] = message.includes(journals[0]!)
      ? journals
      : [...journals].reverse()

    const output = expectFirstStop(cwd, first!)
    expect(output).toMatch(deferred(later!, first!))
  })
}

test('doctor warns on a bad route that sync does not check without a personal profile', () => {
  const { cwd, root, flags } = targetFixture('user')
  install(cwd, 'review-check', flags)
  install(cwd, 'beta', flags)
  removeProfile(root)
  const selections = join(root, '.atlas/atlas.skills.json')
  const state = JSON.parse(readFileSync(selections, 'utf8'))
  delete state.skills.beta
  writeFileSync(selections, JSON.stringify(state))
  badRoute(root, 'beta', '.agents/skills/wrong-name')

  expect(run(cwd, 'sync', '--dry-run', ...flags).code).toBe(0)
  expect(run(cwd, 'sync', ...flags).code).toBe(0)

  const doctor = run(cwd, 'doctor', ...flags)
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toMatch(
    diagnosticRow('warn', '~/.agents/skills/wrong-name'),
  )
})

// #265: sync never reads an install record that has no pin, so a locked
// folder behind its link does not stop sync, and doctor only warns.
unixTest(
  'doctor warns on an unpinned install record behind a locked link without a personal profile',
  () => {
    const { cwd, root, flags } = targetFixture('user')
    install(cwd, 'review-check', flags)
    removeProfile(root)

    for (const file of ['atlas.skills.json', 'atlas.skills.lock.json']) {
      const path = join(root, '.atlas', file)
      const state = JSON.parse(readFileSync(path, 'utf8'))
      delete state.skills['review-check']
      writeFileSync(path, JSON.stringify(state))
    }

    const copy = join(root, '.agents/skills/review-check')
    const locked = join(root, '..', 'locked')
    mkdirSync(locked)
    renameSync(copy, join(locked, 'review-check'))
    symlinkSync(join(locked, 'review-check'), copy, 'dir')
    chmodSync(locked, 0o000)

    try {
      expect(run(cwd, 'sync', '--dry-run', ...flags).code).toBe(0)
      expect(run(cwd, 'sync', ...flags).code).toBe(0)

      const doctor = run(cwd, 'doctor', ...flags)
      expect(doctor.code).toBe(0)
      expect(failedRows(doctor.stdout)).toEqual([])

      expect(doctor.stdout).toMatch(
        diagnosticRow('warn', '~/.agents/skills/review-check'),
      )
    } finally {
      chmodSync(locked, 0o755)
    }
  },
)

test('doctor gives the planner message for a bad selected route without a personal profile', () => {
  const { cwd, root, flags } = targetFixture('user')
  install(cwd, 'beta', flags)
  removeProfile(root)
  badRoute(root, 'beta', '.agents/skills/wrong-name')

  const message = syncFailure(run(cwd, 'sync', ...flags))
  expect(message).toStartWith('Skill "beta" did not sync.')

  expectFirstStop(cwd, '~/.agents/skills/wrong-name', flags)
})

function removeProfile(root: string) {
  rmSync(join(root, '.atlas/atlas.json'))
}
