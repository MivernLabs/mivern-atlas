import {
  chmodSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  skillsSupport,
} from '../../support/index.ts'
import { targetFixture } from './helpers.ts'
import {
  badRoute,
  deferred,
  editSection,
  expectFirstStop,
  holdWriteLock,
  install,
  writeLock,
} from './stop-order.ts'

const { test } = homesSupport
const { interruptRemoval, success } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')
const blocked = '.agents/skills/blocked-skill'

const corrupt =
  '.atlas/skill-transactions/11111111-2222-3333-4444-555555555555.json'

function writeJournal(root: string, journal: string) {
  mkdirSync(join(root, journal, '..'), { recursive: true })
  writeFileSync(join(root, journal), '{')
}

// Sync finds an unmanaged folder where it installs the skill.
function blockTarget(root: string) {
  rmSync(join(root, blocked), { recursive: true })
  mkdirSync(join(root, blocked))
}

// A scope whose AGENTS.md has an Atlas section.
function scopedGuidance(cwd: string, folder = 'packages/app') {
  mkdirSync(join(cwd, folder), { recursive: true })
  mkdirSync(join(cwd, '.atlas/scopes', folder), { recursive: true })
  writeFileSync(join(cwd, '.atlas/scopes', folder, 'app.md'), '# App\n')
  const path = join(cwd, 'atlas.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.scopes = { [folder]: { packs: {} } }
  writeFileSync(path, JSON.stringify(manifest))
  success(cwd, 'sync')

  return `${folder}/AGENTS.md`
}

unixTest(
  'doctor names an unreadable journal before a bad route without a personal profile',
  () => {
    const { cwd, root, flags } = targetFixture('user')
    install(cwd, 'review-check', flags)
    rmSync(join(root, '.atlas/atlas.json'))
    badRoute(root, 'review-check', '.agents/skills/wrong-name')

    const journal =
      '.atlas/skill-removals/22222222-3333-4444-5555-666666666666.json'

    writeJournal(root, journal)
    chmodSync(join(root, journal), 0o000)

    try {
      const output = expectFirstStop(cwd, `~/${journal}`, flags)

      expect(output).toMatch(
        deferred('~/.agents/skills/wrong-name', `~/${journal}`),
      )
    } finally {
      chmodSync(join(root, journal), 0o644)
    }
  },
)

test('doctor names a corrupt journal before a blocked target behind an invalid atlas.json', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'blocked-skill')
  blockTarget(cwd)
  writeJournal(cwd, corrupt)
  writeFileSync(join(cwd, 'atlas.json'), '{bad')

  const output = expectFirstStop(cwd, 'atlas.json')
  expect(output).toMatch(deferred(corrupt, 'atlas.json'))
  expect(output).toMatch(deferred(`${blocked}/SKILL.md`, corrupt))
})

unixTest(
  'doctor names a blocked target before a retirement behind a held write lock',
  () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'blocked-skill')
    install(cwd, 'second-skill')
    blockTarget(cwd)
    mkdirSync(join(cwd, '.claude/skills'), { recursive: true })
    const selections = join(cwd, 'atlas.skills.json')
    const state = JSON.parse(readFileSync(selections, 'utf8'))
    state.skills['second-skill'].hosts = ['claude']
    writeFileSync(selections, JSON.stringify(state))
    const retiring = join(cwd, '.agents/skills/second-skill/SKILL.md')
    chmodSync(retiring, 0o000)
    const lock = holdWriteLock(cwd)

    try {
      const output = expectFirstStop(cwd, writeLock)
      expect(output).toMatch(deferred(`${blocked}/SKILL.md`, writeLock))

      expect(output).toMatch(
        deferred('.agents/skills/second-skill/SKILL.md', `${blocked}/SKILL.md`),
      )
    } finally {
      lock.release()
      chmodSync(retiring, 0o644)
    }
  },
)

test('doctor names scoped guidance before a blocked target', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'blocked-skill')
  const scoped = scopedGuidance(cwd)
  editSection(join(cwd, 'AGENTS.md'))
  editSection(join(cwd, scoped))
  blockTarget(cwd)

  const output = expectFirstStop(cwd, 'AGENTS.md')
  expect(output).toMatch(deferred(scoped, 'AGENTS.md'))
  expect(output).toMatch(deferred(`${blocked}/SKILL.md`, scoped))
})

test('doctor names root guidance before scoped guidance behind a held write lock', () => {
  const { cwd } = targetFixture('project')
  const scoped = scopedGuidance(cwd)
  editSection(join(cwd, 'AGENTS.md'))
  editSection(join(cwd, scoped))
  const lock = holdWriteLock(cwd)

  try {
    const output = expectFirstStop(cwd, writeLock)
    expect(output).toMatch(deferred('AGENTS.md', writeLock))
    expect(output).toMatch(deferred(scoped, 'AGENTS.md'))
  } finally {
    lock.release()
  }
})

unixTest(
  'doctor names scoped guidance before a staging folder that recovery cannot clean',
  () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    const scoped = scopedGuidance(cwd)

    interruptRemoval(cwd, 'afterRemove')

    const records = join(cwd, '.atlas/skill-removals')
    const [record] = readdirSync(records)
    const { staging } = JSON.parse(readFileSync(join(records, record!), 'utf8'))
    const stage = join(cwd, staging)
    editSection(join(cwd, 'AGENTS.md'))
    editSection(join(cwd, scoped))
    chmodSync(stage, 0o500)

    try {
      const output = expectFirstStop(cwd, 'AGENTS.md')
      expect(output).toMatch(deferred(scoped, 'AGENTS.md'))

      expect(output).toMatch(
        deferred(`.atlas/skill-removals/${record}`, scoped),
      )
    } finally {
      chmodSync(stage, 0o700)
    }
  },
)

unixTest(
  'doctor leaves an unreadable journal that is not named by a transaction id to sync',
  () => {
    const { cwd } = targetFixture('project')
    const journal = '.atlas/skill-transactions/not-a-uuid.json'
    writeJournal(cwd, journal)
    chmodSync(join(cwd, journal), 0o000)
    const lock = holdWriteLock(cwd)

    try {
      const output = expectFirstStop(cwd, writeLock)
      expect(output).not.toMatch(diagnosticRow('fail', journal))
    } finally {
      lock.release()
      chmodSync(join(cwd, journal), 0o644)
    }
  },
)
