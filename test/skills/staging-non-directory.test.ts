import {
  lstatSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

import {
  expectRecoveryStop,
  interruptedRecovery,
  unreadableStagingMessage,
} from '../support/staging-recovery.ts'

const { test } = homesSupport

const { success } = skillsSupport

const posix = process.platform !== 'win32'
const skipPermissions = !posix || process.getuid?.() === 0

function stagingEntryMessage(
  recovery: ReturnType<typeof interruptedRecovery>,
  entry: string,
): string {
  const { base, journal, stage, destination, scope } = recovery

  const flags =
    scope.length > 0 ? ` --scope user --home ${shellArgument(base)}` : ''

  return `Unexpected or modified content in skill transaction ${shownPath(journal)}. Check this entry: ${shownPath(entry)}. Atlas keeps the journal. Inspect ${shownPath(stage)} and ${shownPath(destination)} for manual recovery. Then run atlas sync${flags}.`
}

function expectBlockedRecovery(
  at: 'staging' | 'staged',
  replace: (path: string, base: string) => void,
  kind: 'install' | 'removal' = 'install',
) {
  const recovery = interruptedRecovery({ kind })
  const { base, stage } = recovery
  const obstruction = at === 'staging' ? stage : join(stage, 'staged')
  renameSync(obstruction, join(base, 'original-folder'))
  replace(obstruction, base)

  const originalEntry = lstatSync(obstruction)
  expectRecoveryStop(recovery, stagingEntryMessage(recovery, obstruction))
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
      expect(
        Bun.spawnSync(['mkfifo', path], { env: childEnvironment({}) }).exitCode,
      ).toBe(0)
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
    const recovery = interruptedRecovery({ layout: 'project' })
    const { cwd, stage, records } = recovery
    const original = join(cwd, 'original-folder')
    renameSync(stage, original)
    symlinkSync(join(cwd, 'missing-folder'), stage)

    expectRecoveryStop(recovery, stagingEntryMessage(recovery, stage))

    renameSync(stage, join(cwd, 'link-aside'))
    renameSync(original, stage)
    success(cwd, 'sync')
    expect(readdirSync(records)).toEqual([])
  },
)

test.skipIf(skipPermissions)(
  'an unsearchable staging folder stops install recovery until access is restored',
  () => {
    const recovery = interruptedRecovery({ layout: 'project' })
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
    const recovery = interruptedRecovery({ layout: 'project' })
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
