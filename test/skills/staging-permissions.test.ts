import { join, dirname } from 'node:path'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { prepareSkillSync } from '../../src/skills/index.ts'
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
const { run } = skillsSupport
const skipPermissions = process.platform === 'win32' || process.getuid?.() === 0

function cannotRemove(path: string, flags: string): string {
  return `Atlas cannot remove the staging entry ${shownPath(path)} (EACCES). Atlas keeps the journal. Restore access to the entry and its parent folder. Then run atlas sync${flags}.`
}

function withoutWriteAccess(path: string, check: () => void): void {
  const mode = lstatSync(path).mode
  chmodSync(path, 0o500)

  try {
    check()
  } finally {
    chmodSync(path, mode & 0o7777)
  }
}

for (const { kind, child, phase } of [
  { kind: 'removal', child: '', phase: 'default' },
  { kind: 'install', child: 'staged', phase: 'default' },
  { kind: 'install', child: 'previous', phase: 'cleanup' },
  { kind: 'removal', child: 'previous', phase: 'cleanup' },
] as const) {
  test.skipIf(skipPermissions)(
    `an unreadable ${child || 'staging'} folder stops ${kind} recovery until access is restored`,
    () => {
      const recovery = interruptedRecovery({ kind, phase })
      const { base, cwd, records, scope, stage } = recovery
      const path = join(stage, child)
      const flags = ` --scope user --home ${shellArgument(base)}`

      withoutAccess(path, () =>
        expectRecoveryStop(
          recovery,
          unreadableStagingMessage(path, kind, flags),
        ),
      )

      expect(run(cwd, 'sync', ...scope).code).toBe(0)
      expect(readdirSync(records)).toEqual([])
      expect(existsSync(stage)).toBe(false)
    },
  )
}

for (const { kind, child, phase } of [
  { kind: 'install', child: 'staged', phase: 'before cleanup' },
  { kind: 'install', child: 'staged', phase: 'during cleanup' },
  { kind: 'install', child: 'previous', phase: 'during cleanup' },
  { kind: 'removal', child: 'previous', phase: 'during cleanup' },
] as const) {
  test.skipIf(skipPermissions)(
    `a searchable staging folder without write access stops ${kind} recovery of ${child} ${phase}`,
    () => {
      const recovery = interruptedRecovery({
        kind,
        phase: child === 'previous' ? 'cleanup' : 'default',
      })

      const { base, cwd, records, scope, stage } = recovery
      const path = join(stage, child)
      const flags = ` --scope user --home ${shellArgument(base)}`
      const message = cannotRemove(path, flags)
      const mode = lstatSync(stage).mode

      if (child === 'staged' && phase === 'during cleanup') {
        // Older Atlas saved this flag and removed the file before rmdir failed.
        unlinkSync(join(path, 'SKILL.md'))
        const transaction = JSON.parse(recovery.before)
        transaction.cleaning = true
        recovery.before = JSON.stringify(transaction) + '\n'
        writeFileSync(recovery.journal, recovery.before)
      }

      chmodSync(stage, 0o500)

      try {
        expectRecoveryStop(recovery, message)
        expect(existsSync(path)).toBe(true)
      } finally {
        chmodSync(stage, mode & 0o7777)
      }

      expect(run(cwd, 'sync', ...scope).code).toBe(0)
      expect(readdirSync(records)).toEqual([])
      expect(existsSync(stage)).toBe(false)
    },
  )
}

for (const { kind, child, phase } of [
  { kind: 'install', child: 'staged', phase: 'default' },
  { kind: 'install', child: 'previous', phase: 'cleanup' },
  { kind: 'removal', child: 'previous', phase: 'cleanup' },
] as const) {
  test.skipIf(skipPermissions)(
    `${kind} recovery names an unreadable or non-writable folder inside ${child}`,
    () => {
      const recovery = interruptedRecovery({ kind, phase, nested: true })
      const { base, cwd, records, scope, stage } = recovery
      const folder = join(stage, child)
      const nested = join(folder, 'sub')
      const flags = ` --scope user --home ${shellArgument(base)}`

      withoutAccess(nested, () =>
        expectRecoveryStop(
          recovery,
          unreadableStagingMessage(nested, kind, flags),
        ),
      )

      for (const path of [folder, nested]) {
        withoutWriteAccess(path, () =>
          expectRecoveryStop(recovery, cannotRemove(path, flags)),
        )
      }

      expect(run(cwd, 'sync', ...scope).code).toBe(0)
      expect(readdirSync(records)).toEqual([])
    },
  )
}

test.skipIf(skipPermissions)(
  'recovery names an unreadable file inside previous',
  () => {
    const recovery = interruptedRecovery({ kind: 'removal', phase: 'cleanup' })
    const { base, cwd, records, scope, stage } = recovery
    const path = join(stage, 'previous/.atlas-skill.json')
    const flags = ` --scope user --home ${shellArgument(base)}`
    const message = `Atlas cannot read the staging file ${shownPath(path)} from an interrupted removal. That file may belong to the skill copy from before the removal. Atlas keeps the journal and stops on every rerun. Give Atlas access to the file and every folder along its path. Then run atlas sync${flags}.`

    withoutAccess(path, () => expectRecoveryStop(recovery, message))

    expect(run(cwd, 'sync', ...scope).code).toBe(0)
    expect(readdirSync(records)).toEqual([])
  },
)

test.skipIf(skipPermissions)(
  'removal names the staging folder when it cannot move a copy into it',
  () => {
    const recovery = interruptedRecovery({
      kind: 'removal',
      phase: 'afterWrite',
    })

    const { base, cwd, records, scope, stage } = recovery
    const flags = ` --scope user --home ${shellArgument(base)}`

    expect(existsSync(join(stage, 'previous'))).toBe(false)

    withoutWriteAccess(stage, () =>
      expectRecoveryStop(recovery, cannotRemove(stage, flags)),
    )

    expect(run(cwd, 'sync', ...scope).code).toBe(0)
    expect(readdirSync(records)).toEqual([])
  },
)

for (const kind of ['install', 'removal'] as const) {
  for (const phase of ['unstarted', 'copied'] as const) {
    test.skipIf(skipPermissions)(
      `${kind} recovery keeps the ${phase} journal if it cannot remove an empty staging folder`,
      () => {
        const recovery = interruptedRecovery({
          kind,
          phase: phase === 'copied' ? 'default' : phase,
        })

        const { base, cwd, records, scope, stage } = recovery
        const flags = ` --scope user --home ${shellArgument(base)}`

        if (phase === 'copied') {
          renameSync(stage, join(base, 'staging-aside'))
          mkdirSync(stage)
        }

        withoutWriteAccess(dirname(stage), () =>
          expectRecoveryStop(recovery, cannotRemove(stage, flags)),
        )

        expect(run(cwd, 'sync', ...scope).code).toBe(0)
        expect(readdirSync(records)).toEqual([])
        expect(existsSync(stage)).toBe(false)
      },
    )
  }
}

test.skipIf(skipPermissions)(
  'a failed rmdir after planning leaves a copied install journal safe to retry',
  async () => {
    const { base, cwd, journal, records, scope, stage } = interruptedRecovery({
      phase: 'cleanup',
    })

    const flags = ` --scope user --home ${shellArgument(base)}`
    renameSync(stage, join(base, 'staging-aside'))
    mkdirSync(stage)
    // A copied journal does not prove that Atlas owns the published copy.
    const savedCopy = join(base, 'published-aside')
    renameSync(join(dirname(stage), 'review-check'), savedCopy)

    const sync = await prepareSkillSync(cwd, { scope: 'user', flags }, base)

    await sync.withWrite(new Set(), async () => {
      const prepared = sync.validate()

      withoutWriteAccess(dirname(stage), () => {
        expect(() => sync.apply(prepared)).toThrow(cannotRemove(stage, flags))
      })
    })

    const transaction = JSON.parse(readFileSync(journal, 'utf8'))
    expect(transaction).not.toHaveProperty('identity')
    expect(transaction).not.toHaveProperty('publication')
    expect(existsSync(stage)).toBe(true)
    expect(run(cwd, 'sync', ...scope).code).toBe(0)
    expect(readdirSync(records)).toEqual([])
    expect(existsSync(join(savedCopy, 'SKILL.md'))).toBe(true)
    expect(existsSync(stage)).toBe(false)
  },
)

test.skipIf(skipPermissions)(
  'a denied rename after planning names the staging entry and keeps the removal journal',
  async () => {
    const { base, before, cwd, journal, records, scope, stage } =
      interruptedRecovery({ kind: 'removal', phase: 'afterWrite' })

    const flags = ` --scope user --home ${shellArgument(base)}`
    const backup = join(stage, 'previous')
    const message = `Atlas cannot move the staging entry ${shownPath(backup)} (EACCES). Atlas keeps the journal. Restore access to the entry and its parent folder. Then run atlas sync${flags}.`
    const sync = await prepareSkillSync(cwd, { scope: 'user', flags }, base)

    await sync.withWrite(new Set(), async () => {
      const prepared = sync.validate()

      withoutWriteAccess(stage, () => {
        expect(() => sync.apply(prepared)).toThrow(message)
      })
    })

    expect(readFileSync(journal, 'utf8')).toBe(before)
    expect(existsSync(backup)).toBe(false)
    expect(run(cwd, 'sync', ...scope).code).toBe(0)
    expect(readdirSync(records)).toEqual([])
  },
)
