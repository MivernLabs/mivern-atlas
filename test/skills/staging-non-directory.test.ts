import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, interrupt, localSkill, run, success } =
  skillsSupport

const posix = process.platform !== 'win32'
const skipPermissions = !posix || process.getuid?.() === 0

function interruptedRecovery(
  kind: 'install' | 'removal' = 'install',
  layout: 'user' | 'project' = 'user',
) {
  const cwd = fixture()
  const base = layout === 'user' ? join(homeFixture(), 'atlas home') : cwd
  const host = layout === 'user' ? 'claude' : 'codex'
  const scope = layout === 'user' ? ['--scope', 'user', '--home', base] : []

  if (layout === 'user') mkdirSync(base)

  localSkill(cwd)
  success(cwd, 'init', ...scope)

  const options =
    layout === 'user'
      ? `scope: "user", home: ${JSON.stringify(base)}`
      : 'scope: "project"'

  if (kind === 'removal') {
    success(cwd, 'skill', 'add', './review-check', '--host', host, ...scope)

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", { ${options} }, { afterJournal: () => process.exit(75) })`,
      base,
    )
  } else {
    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { ${options}, hosts: ["${host}"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
      base,
    )
  }

  const records = join(
    base,
    kind === 'removal' ? '.atlas/skill-removals' : '.atlas/skill-transactions',
  )

  const [record] = readdirSync(records)

  if (record === undefined)
    throw new Error('Expected an interrupted skill journal.')

  const journal = join(records, record)
  const before = readFileSync(journal, 'utf8')
  const { staging } = JSON.parse(before)
  const stage = join(base, staging)
  const hostDirectory = host === 'claude' ? '.claude' : '.agents'
  const destination = join(base, hostDirectory, 'skills/review-check')
  const message = `Unexpected or modified content in skill transaction ${shownPath(journal)}. Atlas keeps the journal. Inspect ${shownPath(stage)} and ${shownPath(destination)} for manual recovery.`

  return {
    cwd,
    base,
    host,
    scope,
    kind,
    records,
    journal,
    before,
    stage,
    message,
  }
}

function expectRecoveryStop(
  recovery: ReturnType<typeof interruptedRecovery>,
  message: string,
) {
  const { cwd, host, scope, kind, journal, before } = recovery

  const commands = [
    ['sync'],
    ['sync', '--dry-run'],
    ['doctor'],
    ['skill', 'add', './review-check', '--host', host],
    ['skill', 'remove', 'review-check'],
  ]

  for (const args of commands) {
    const result = run(cwd, ...args, ...scope)
    const doctor = args[0] === 'doctor'
    const output = doctor ? result.stdout : result.stderr

    expect(result.code).toBe(1)

    expect(output).toContain(
      doctor ? `Recorded skill ${kind} stops atlas sync. ${message}` : message,
    )

    expect(output).not.toMatch(/(?:ENOTDIR|ELOOP|EACCES|EPERM):/)
    expect(readFileSync(journal, 'utf8')).toBe(before)
  }
}

function expectBlockedRecovery(
  at: 'staging' | 'staged',
  replace: (path: string, base: string) => void,
  kind: 'install' | 'removal' = 'install',
) {
  const recovery = interruptedRecovery(kind)
  const { base, stage, message } = recovery
  const obstruction = at === 'staging' ? stage : join(stage, 'staged')
  renameSync(obstruction, join(base, 'original-folder'))
  replace(obstruction, base)

  const originalEntry = lstatSync(obstruction)
  expectRecoveryStop(recovery, message)
  expect(lstatSync(obstruction).ino).toBe(originalEntry.ino)
}

test.each([
  ['staging', 'install'],
  ['staged', 'install'],
  ['staging', 'removal'],
] as const)(
  'a regular file replacing the %s folder stops %s recovery',
  (at, kind) => {
    expectBlockedRecovery(
      at,
      (path) => writeFileSync(path, 'Keep this file.\n'),
      kind,
    )
  },
)

test.skipIf(!posix)(
  'a FIFO replacing the staging folder stops install recovery',
  () => {
    expectBlockedRecovery('staging', (path) => {
      expect(Bun.spawnSync(['mkfifo', path]).exitCode).toBe(0)
    })
  },
)

test.skipIf(!posix)(
  'a link to a file replacing the staging folder stops install recovery',
  () => {
    expectBlockedRecovery('staging', (path, home) => {
      const target = join(home, 'file')
      writeFileSync(target, 'Keep this file.\n')
      symlinkSync(target, path)
    })
  },
)

test.skipIf(!posix)('a link through a file stops install recovery', () => {
  expectBlockedRecovery('staging', (path, base) => {
    const file = join(base, 'file')
    writeFileSync(file, 'Keep this file.\n')
    symlinkSync(join(file, 'child'), path)
  })
})

test.skipIf(!posix)('a staging link loop stops install recovery', () => {
  expectBlockedRecovery('staging', (path) => symlinkSync(path, path))
})

test.skipIf(!posix)(
  'a broken staging link stops project install recovery until the folder is restored',
  () => {
    const recovery = interruptedRecovery('install', 'project')
    const { cwd, stage, message, records } = recovery
    const original = join(cwd, 'original-folder')
    renameSync(stage, original)
    symlinkSync(join(cwd, 'missing-folder'), stage)

    expectRecoveryStop(recovery, message)

    renameSync(stage, join(cwd, 'link-aside'))
    renameSync(original, stage)
    success(cwd, 'sync')
    expect(readdirSync(records)).toEqual([])
  },
)

function unreadableStagingMessage(stage: string): string {
  return `Atlas cannot read the staging folder ${shownPath(stage)} from an interrupted install. That folder may hold the skill copy from before the install. Atlas keeps the record and stops on every rerun. Give Atlas access to every folder along that path. Then run atlas sync.`
}

test.skipIf(skipPermissions)(
  'an unsearchable staging folder stops install recovery until access is restored',
  () => {
    const recovery = interruptedRecovery('install', 'project')
    const { cwd, stage, records } = recovery
    const message = unreadableStagingMessage(stage)

    withoutAccess(stage, () => expectRecoveryStop(recovery, message))

    success(cwd, 'sync')
    expect(readdirSync(records)).toEqual([])
  },
)

test.skipIf(skipPermissions)(
  'staging links blocked by folder permissions stop install recovery',
  () => {
    const recovery = interruptedRecovery('install', 'project')
    const { cwd, stage } = recovery
    const folder = join(cwd, 'original-folder')
    const file = join(folder, 'file')
    renameSync(stage, folder)
    writeFileSync(file, 'Keep this file.\n')

    for (const [index, target] of [folder, file].entries()) {
      symlinkSync(target, stage)

      withoutAccess(folder, () =>
        expectRecoveryStop(recovery, unreadableStagingMessage(stage)),
      )

      renameSync(stage, join(cwd, `link-aside-${index}`))
    }
  },
)
