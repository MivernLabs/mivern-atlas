import { join } from 'node:path'
import { mkdirSync, renameSync, symlinkSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { homeFixture, run, personalUpdate, expectRecovered } = skillsSupport

test.each(['loop', 'chain longer than 40 links'] as const)(
  'sync and doctor give link advice for a %s',
  (scenario) => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const recorded = join(home, 'original')
    const first = join(home, 'link-0')
    const saved = join(home, 'original-link')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(recorded)
      mkdirSync(join(home, '.claude'))
      symlinkSync(recorded, claude, 'dir')
    })

    if (scenario === 'loop') {
      symlinkSync(join(home, 'link-1'), first, 'dir')
      symlinkSync(first, join(home, 'link-1'), 'dir')
    } else {
      // Build the links without resolving them. Some platforms reject the
      // chain in realpath before Atlas can follow the individual targets.
      for (let index = 0; index < 41; index++) {
        symlinkSync(
          join(home, `link-${index + 1}`),
          join(home, `link-${index}`),
          'dir',
        )
      }
    }

    renameSync(claude, saved)
    symlinkSync(first, claude, 'dir')

    const step = `That link no longer leads to ${shownPath(recorded)}.`
    const repair = `Make the link lead to ${shownPath(recorded)} again.`
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(step)
    expect(sync.stderr).toContain(repair)
    expect(sync.stderr).not.toContain('Report this error')

    const doctor = run(cwd, 'doctor', ...scope)
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')
    expect(doctor.stdout).toContain(step)
    expect(doctor.stdout).toContain(repair)
    expect(doctor.stdout).not.toContain('changed during reconciliation')

    renameSync(claude, join(home, 'broken-link'))
    renameSync(saved, claude)
    expectRecovered(cwd, scope, home)
  },
)
