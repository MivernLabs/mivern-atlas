import {
  chmodSync,
  mkdirSync,
  readFileSync,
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
import { syncFailure, targetFixture } from './helpers.ts'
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
const { run, success } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')
const journals = '.atlas/skill-transactions'
const journal = `${journals}/11111111-2222-3333-4444-555555555555.json`

unixTest(
  'doctor reports an unreadable journal before a held write lock',
  () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    mkdirSync(join(cwd, journals), { recursive: true })
    writeFileSync(join(cwd, journal), '{}')
    chmodSync(join(cwd, journal), 0o000)
    const lock = holdWriteLock(cwd)

    try {
      const output = expectFirstStop(cwd, journal)
      expect(output).toMatch(deferred(writeLock, journal))
    } finally {
      lock.release()
      chmodSync(join(cwd, journal), 0o644)
    }
  },
)

test('doctor reports a file in place of the journal folder before edited guidance', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  rmSync(join(cwd, journals), { recursive: true, force: true })
  writeFileSync(join(cwd, journals), 'not a folder')
  editSection(join(cwd, 'AGENTS.md'))

  const output = expectFirstStop(cwd, journals)
  expect(output).toMatch(deferred('AGENTS.md', journals))
  expect(output).not.toMatch(diagnosticRow('fail', 'skills'))
})

for (const later of ['AGENTS.md', '.agents/skills/wrong-name']) {
  test(`doctor reports a corrupt journal before ${later}`, () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    mkdirSync(join(cwd, journals), { recursive: true })
    writeFileSync(join(cwd, journal), '{')

    if (later === 'AGENTS.md') editSection(join(cwd, later))
    else badRoute(cwd, 'review-check', later)

    const output = expectFirstStop(cwd, journal)

    expect(output).toMatch(deferred(later, journal))
  })
}

test('doctor defers a second bad recorded route', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  install(cwd, 'second-skill')
  badRoute(cwd, 'review-check', '.agents/skills/wrong-name')
  badRoute(cwd, 'second-skill', '.agents/skills/wrong-second')

  const output = expectFirstStop(cwd, '.agents/skills/wrong-name')

  expect(output).toMatch(
    deferred('.agents/skills/wrong-second', '.agents/skills/wrong-name'),
  )
})

for (const skillState of ['empty lock', 'schema', 'installs folder']) {
  test(`doctor reports the skill ${skillState} before an invalid personal atlas.json`, () => {
    const { cwd, root, flags } = targetFixture('user')
    install(cwd, 'review-check', flags)
    writeFileSync(join(root, '.atlas/atlas.json'), '{bad')
    const lock = join(root, '.atlas/atlas.skills.lock.json')
    const installs = join(root, '.atlas/skill-installs.json')

    if (skillState === 'empty lock') writeFileSync(lock, '')
    if (skillState === 'schema')
      writeFileSync(lock, JSON.stringify({ schema: 2, skills: {} }))

    if (skillState === 'installs folder') {
      rmSync(installs)
      mkdirSync(installs)
    }

    const first =
      skillState === 'installs folder'
        ? '~/.atlas/skill-installs.json'
        : '~/.atlas/atlas.skills.lock.json'

    const output = expectFirstStop(cwd, first, flags)
    expect(output).toMatch(deferred('~/.atlas/atlas.json', first))
  })
}

test('doctor reports an invalid personal atlas.json once', () => {
  const { cwd, root, flags } = targetFixture('user')
  install(cwd, 'review-check', flags)
  writeFileSync(join(root, '.atlas/atlas.json'), '{bad')

  const output = expectFirstStop(cwd, '~/.atlas/atlas.json', flags)
  expect(output).not.toMatch(/^ {2}\S+ skills /m)
})

test('doctor reports a folder in the rules before one in a scope rule folder', () => {
  const { cwd } = targetFixture('project')
  const folder = 'packages/docs'
  mkdirSync(join(cwd, folder), { recursive: true })
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  manifest.scopes = { [folder]: { packs: {} } }
  writeFileSync(join(cwd, 'atlas.json'), JSON.stringify(manifest))
  success(cwd, 'sync')
  mkdirSync(join(cwd, '.atlas/rules/zzz-nested'))

  mkdirSync(join(cwd, `.atlas/scopes/${folder}/zzz-nested`), {
    recursive: true,
  })

  const output = expectFirstStop(cwd, '.atlas/rules')
  expect(output).toMatch(deferred(`.atlas/scopes/${folder}`, '.atlas/rules'))
  rmSync(join(cwd, '.atlas/rules/zzz-nested'), { recursive: true })

  expectFirstStop(cwd, `.atlas/scopes/${folder}`)
})

test('doctor defers a missing scope folder behind a held write lock', () => {
  const { cwd } = targetFixture('project')
  const folder = 'packages/missing'
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  manifest.scopes = { [folder]: { packs: {} } }
  writeFileSync(join(cwd, 'atlas.json'), JSON.stringify(manifest))
  const lock = holdWriteLock(cwd)

  try {
    const output = expectFirstStop(cwd, writeLock)
    expect(output).toMatch(deferred(folder, writeLock))
  } finally {
    lock.release()
  }

  expectFirstStop(cwd, folder)
})

test('doctor defers a second edited guidance file in project scope', () => {
  const { cwd } = targetFixture('project')
  const folder = 'packages/docs'
  mkdirSync(join(cwd, folder), { recursive: true })
  mkdirSync(join(cwd, `.atlas/scopes/${folder}`), { recursive: true })
  writeFileSync(join(cwd, `.atlas/scopes/${folder}/docs.md`), '# Docs\n')
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  manifest.scopes = { [folder]: { packs: {} } }
  writeFileSync(join(cwd, 'atlas.json'), JSON.stringify(manifest))
  success(cwd, 'sync')
  editSection(join(cwd, 'AGENTS.md'))
  editSection(join(cwd, folder, 'AGENTS.md'))

  const output = expectFirstStop(cwd, 'AGENTS.md')
  expect(output).toMatch(deferred(`${folder}/AGENTS.md`, 'AGENTS.md'))
})

test('doctor defers a second edited guidance file in user scope', () => {
  const { cwd, root, flags } = targetFixture('user')
  editSection(join(root, '.codex/AGENTS.md'))
  editSection(join(root, '.claude/CLAUDE.md'))

  const sync = run(cwd, 'sync', ...flags)

  const first = syncFailure(sync).includes('.codex')
    ? ['~/.codex/AGENTS.md', '~/.claude/CLAUDE.md']
    : ['~/.claude/CLAUDE.md', '~/.codex/AGENTS.md']

  const output = expectFirstStop(cwd, first[0]!, flags)
  expect(output).toMatch(deferred(first[1]!, first[0]!))
})

for (const blocked of ['scope file', 'legacy folder']) {
  test(`doctor defers a ${blocked} behind a held write lock`, () => {
    const { cwd } = targetFixture('project')
    let file = '.atlas/AGENTS.md'

    if (blocked === 'scope file') {
      file = 'packages/web'
      mkdirSync(join(cwd, 'packages'))
      writeFileSync(join(cwd, file), 'not a folder')
      const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
      manifest.scopes = { [file]: { packs: {} } }
      writeFileSync(join(cwd, 'atlas.json'), JSON.stringify(manifest))
    } else {
      mkdirSync(join(cwd, file))
    }

    const lock = holdWriteLock(cwd)

    try {
      const output = expectFirstStop(cwd, writeLock)
      expect(output).toMatch(deferred(file, writeLock))
    } finally {
      lock.release()
    }
  })
}

test('doctor defers a bad recorded route behind a blocked target without a personal profile', () => {
  const { cwd, root, flags } = targetFixture('user')
  install(cwd, 'review-check', flags)
  install(cwd, 'blocked-skill', flags)
  rmSync(join(root, '.atlas/atlas.json'))
  badRoute(root, 'review-check', '.agents/skills/wrong-name')
  const target = join(root, '.agents/skills/blocked-skill')
  rmSync(target, { recursive: true })
  mkdirSync(target)

  const output = expectFirstStop(
    cwd,
    '~/.agents/skills/blocked-skill/SKILL.md',
    flags,
  )

  expect(output).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/wrong-name',
      'atlas sync stops at ~/.agents/skills/blocked-skill/SKILL.md first. After you fix it, atlas sync stops here.',
    ),
  )
})

test('doctor fails a folder in place of .gitignore without a personal profile', () => {
  const { cwd, root, flags } = targetFixture('user')
  rmSync(join(root, '.atlas/atlas.json'))
  rmSync(join(root, '.atlas/.gitignore'), { force: true })
  mkdirSync(join(root, '.atlas/.gitignore'))

  expect(run(cwd, 'sync', '--dry-run', ...flags).code).toBe(1)
  expectFirstStop(cwd, '~/.atlas/.gitignore', flags)
})

test('doctor keeps the stale guidance line behind a failed scope rule folder', () => {
  const { cwd } = targetFixture('project')
  const folder = 'packages/docs'
  mkdirSync(join(cwd, folder), { recursive: true })
  const path = join(cwd, 'atlas.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.scopes = { [folder]: { packs: {} } }
  writeFileSync(path, JSON.stringify(manifest))
  success(cwd, 'sync')

  mkdirSync(join(cwd, `.atlas/scopes/${folder}/zzz-nested`), {
    recursive: true,
  })

  manifest.scopes['packages/missing'] = { packs: {} }
  writeFileSync(path, JSON.stringify(manifest))

  const output = expectFirstStop(cwd, `.atlas/scopes/${folder}`)

  expect(output).toMatch(
    diagnosticRow(
      'fail',
      'AGENTS.md',
      'Generated guidance is missing or stale.',
    ),
  )
})
