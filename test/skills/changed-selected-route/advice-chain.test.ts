import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  skillsSupport,
} from '../../support/index.ts'
import { targetFixture } from './helpers.ts'
import {
  expectFirstStop,
  holdWriteLock,
  install,
  writeLock,
} from './stop-order.ts'

const { test } = homesSupport
const { interruptRemoval } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')

const journal =
  '.atlas/skill-transactions/00000000-0000-0000-0000-000000000001.json'

// What sync does once it passes the stop at earlier.
function after(earlier: string, effect: string) {
  return `atlas sync stops at ${earlier} first. After you fix it, atlas sync ${effect}`
}

test('doctor names the last stop before a copy whose recorded removal sync finishes', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  interruptRemoval(cwd, 'afterWrite')
  mkdirSync(join(cwd, '.atlas/skill-transactions'), { recursive: true })
  writeFileSync(join(cwd, journal), '{}')
  const lock = holdWriteLock(cwd)

  try {
    const output = expectFirstStop(cwd, writeLock)
    const copy = '.agents/skills/review-check/.atlas-skill.json'

    expect(output).toMatch(diagnosticRow('warn', copy))
    expect(output).toContain(after(journal, "finishes this copy's recorded"))
    expect(output).not.toContain(after(writeLock, 'finishes'))
  } finally {
    lock.release()
  }
})

unixTest(
  'doctor names the write lock before journal cleanup behind an unreadable lock file',
  () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    interruptRemoval(cwd, 'afterRemove')
    const [record] = readdirSync(join(cwd, '.atlas/skill-removals'))
    const lockFile = join(cwd, 'atlas.lock.json')
    chmodSync(lockFile, 0o000)
    const lock = holdWriteLock(cwd)

    try {
      const output = expectFirstStop(cwd, 'atlas.lock.json')

      expect(output).toMatch(
        diagnosticRow(
          'warn',
          `.atlas/skill-removals/${record}`,
          `Recorded skill removal has unfinished cleanup. ${after(writeLock, 'finishes cleanup')}`,
        ),
      )

      expect(output).not.toContain('Run atlas sync to recover it.')
      expect(output).toContain(after(writeLock, 'recovers it.'))
    } finally {
      lock.release()
      chmodSync(lockFile, 0o644)
    }
  },
)
