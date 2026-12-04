import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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
const guidanceLock = 'atlas.lock.json'
const writeLock = '.atlas/.write-lock'
const rules = '.atlas/rules'
const unixTest = test.skipIf(process.platform === 'win32')

function install(cwd: string, name: string) {
  namedSkill(cwd, name)
  success(cwd, 'skill', 'add', `./${name}`, '--host', 'codex')
}

function editGuidance(cwd: string) {
  const file = join(cwd, 'AGENTS.md')
  const original = readFileSync(file, 'utf8')

  writeFileSync(
    file,
    original.replace('<!-- atlas:end -->', 'Local edit\n<!-- atlas:end -->'),
  )
}

function emptySkillLock(cwd: string): () => void {
  const path = join(cwd, skillLock)
  const original = readFileSync(path, 'utf8')
  writeFileSync(path, '')

  return () => writeFileSync(path, original)
}

// Sync's first failure is the only failed doctor row, with sync's message.
function expectFirstStop(cwd: string, file: string) {
  const sync = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')
  const message = syncFailure(sync)

  expect([sync.code, doctor.code]).toEqual([1, 1])
  expect(failedRows(doctor.stdout)).toEqual([expect.stringContaining(message)])
  expect(doctor.stdout).toMatch(diagnosticRow('fail', file, message))

  return doctor.stdout
}

function deferred(file: string, earlier: string, message = '') {
  return diagnosticRow(
    'warn',
    file,
    `atlas sync stops at ${earlier} first. After you fix it, atlas sync stops here. ${message}`,
  )
}

unixTest(
  'doctor reports an unreadable guidance lock before an empty skill lock',
  () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    const restore = emptySkillLock(cwd)
    const lock = join(cwd, guidanceLock)
    chmodSync(lock, 0o000)

    try {
      const output = expectFirstStop(cwd, guidanceLock)
      expect(output).toContain(`Atlas cannot read`)
      expect(output).toMatch(deferred(skillLock, guidanceLock))
    } finally {
      chmodSync(lock, 0o644)
    }

    expectFirstStop(cwd, skillLock)
    restore()
    success(cwd, 'doctor')
  },
)

test('doctor reports a folder in the rules before an empty skill lock', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  const restore = emptySkillLock(cwd)
  const nested = join(cwd, rules, 'zzz-nested')
  mkdirSync(nested)

  const output = expectFirstStop(cwd, rules)
  expect(output).toMatch(deferred(skillLock, rules))

  renameSync(nested, join(cwd, 'zzz-nested'))
  expectFirstStop(cwd, skillLock)
  restore()
  success(cwd, 'doctor')
})

unixTest('doctor reports unreadable rules before an empty skill lock', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  const rule = join(cwd, rules, 'project.md')
  writeFileSync(rule, '# Project rules\n')
  success(cwd, 'sync')
  const restore = emptySkillLock(cwd)
  chmodSync(rule, 0o000)

  try {
    const output = expectFirstStop(cwd, rules)
    expect(output).toMatch(deferred(skillLock, rules))
  } finally {
    chmodSync(rule, 0o644)
  }

  expectFirstStop(cwd, skillLock)
  restore()
  success(cwd, 'doctor')
})

test('doctor keeps repair advice for guidance that sync rewrites behind a skill state stop', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  writeFileSync(join(cwd, 'AGENTS.md'), '# Notes\n')
  writeFileSync(join(cwd, 'CLAUDE.md'), '# Claude\n')
  const lock = join(cwd, guidanceLock)
  const original = readFileSync(lock, 'utf8')
  rmSync(lock)
  const restore = emptySkillLock(cwd)

  const sync = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')
  const message = syncFailure(sync)

  expect([sync.code, doctor.code]).toEqual([1, 1])
  expect(doctor.stdout).toMatch(diagnosticRow('fail', skillLock, message))

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      'AGENTS.md',
      'Generated guidance is missing or stale.',
    ),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', guidanceLock, 'Lock is missing or stale.'),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', 'CLAUDE.md', 'Add @AGENTS.md'),
  )

  expect(doctor.stdout).not.toContain('After you fix it')

  restore()
  writeFileSync(lock, original)
})

test('doctor names the skill state file when its schema is wrong', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  editGuidance(cwd)
  const path = join(cwd, skillLock)
  const original = readFileSync(path, 'utf8')
  writeFileSync(path, JSON.stringify({ schema: 2, skills: {} }))

  const output = expectFirstStop(cwd, skillLock)
  expect(output).toMatch(deferred('AGENTS.md', skillLock))

  writeFileSync(path, original)
  expectFirstStop(cwd, 'AGENTS.md')
})

unixTest('doctor names an unreadable skill state file', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  editGuidance(cwd)
  const path = join(cwd, skillLock)
  chmodSync(path, 0o000)

  try {
    const output = expectFirstStop(cwd, skillLock)
    expect(output).toContain('Atlas cannot read')
    expect(output).toMatch(deferred('AGENTS.md', skillLock))
  } finally {
    chmodSync(path, 0o644)
  }

  expectFirstStop(cwd, 'AGENTS.md')
})

test('doctor names a skill state folder that is not a file', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  const lock = takeLock(join(cwd, writeLock), () => new Error('held'))
  const path = join(cwd, '.atlas/skill-installs.json')
  const original = readFileSync(path, 'utf8')
  renameSync(path, join(cwd, 'installs-aside.json'))
  mkdirSync(path)

  try {
    const output = expectFirstStop(cwd, '.atlas/skill-installs.json')
    expect(output).toMatch(deferred(writeLock, '.atlas/skill-installs.json'))
  } finally {
    lock.release()
  }

  renameSync(path, join(cwd, 'installs-dir'))
  writeFileSync(path, original)
})

for (const earlier of [writeLock, guidanceLock]) {
  test(`doctor defers a bad recorded route behind ${earlier}`, () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    const path = join(cwd, '.atlas/skill-installs.json')
    const original = readFileSync(path, 'utf8')
    const records = JSON.parse(original)
    const route = '.agents/skills/wrong-name'
    records.skills['review-check'][0].requested = route
    writeFileSync(path, JSON.stringify(records))

    const lock = join(cwd, guidanceLock)
    const lockText = readFileSync(lock, 'utf8')

    const held =
      earlier === writeLock
        ? takeLock(join(cwd, writeLock), () => new Error('held'))
        : undefined

    if (!held) writeFileSync(lock, '{')

    try {
      const output = expectFirstStop(cwd, earlier)
      expect(output).toMatch(deferred(route, earlier))
    } finally {
      held?.release()
      writeFileSync(lock, lockText)
    }

    expectFirstStop(cwd, route)
  })
}

test('doctor defers edited guidance behind a held write lock', () => {
  const { cwd } = targetFixture('project')
  editGuidance(cwd)
  const lock = takeLock(join(cwd, writeLock), () => new Error('held'))

  try {
    const output = expectFirstStop(cwd, writeLock)
    expect(output).toMatch(deferred('AGENTS.md', writeLock))
  } finally {
    lock.release()
  }

  expectFirstStop(cwd, 'AGENTS.md')
})
