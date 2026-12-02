import { join } from 'node:path'
import {
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { diskCase, tryPhysicalPath } from '../../src/files/index.ts'
import {
  homesSupport,
  keptRemovalSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { homeTest } = homesSupport

const { fixture, homeFixture, personalUpdate, expectRecovered, run } =
  skillsSupport

const { personalCopy, expectStops, expectRestored } = keptRemovalSupport

const probe = fixture()
writeFileSync(join(probe, 'probe'), '')
const keepsSpelling = diskCase(probe) !== 'resolved'

const composedName = 'caf\u00e9'
const decomposedName = composedName.normalize('NFD')
const composedProbe = join(probe, composedName)
const decomposedProbe = join(probe, decomposedName)
mkdirSync(composedProbe)
const originalAccentSpelling = realpathSync(composedProbe)
renameSync(composedProbe, decomposedProbe)

const lacksAccentRename =
  originalAccentSpelling !== composedProbe ||
  tryPhysicalPath(composedProbe) !== decomposedProbe ||
  realpathSync(decomposedProbe) !== decomposedProbe

function expectInstallStop(cwd: string, scope: string[], message: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')
}

homeTest.skipIf(keepsSpelling)(
  'sync and doctor name a plain host folder renamed in letter case',
  () => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const physicalHome = realpathSync(home)
    const recorded = join(physicalHome, '.claude/skills')
    const renamed = join(physicalHome, '.claude/Skills')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(claude, { recursive: true })
    })

    renameSync(recorded, renamed)

    expectInstallStop(
      cwd,
      scope,
      `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install reaches a folder whose path spelling changed. Rename ${shownPath(renamed)} to ${shownPath(recorded)}. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
    )

    renameSync(renamed, recorded)
    expectRecovered(cwd, scope, home)
  },
)

const scenarios = [
  { name: 'target', parent: 'dev', leaf: 'Original' },
  { name: 'parent', parent: 'Dev', leaf: 'original' },
  { name: 'parent and target', parent: 'Dev', leaf: 'Original' },
]

for (const { name, parent, leaf } of scenarios) {
  homeTest.skipIf(keepsSpelling)(
    `sync and doctor name each renamed host link ${name} folder`,
    () => {
      const home = homeFixture()
      const physicalHome = realpathSync(home)
      const claude = join(home, '.claude/skills')
      const original = join(physicalHome, 'dev/original')
      const newParent = join(physicalHome, parent)
      const newLeaf = join(newParent, leaf)
      const restoredLeaf = join(newParent, 'original')
      const oldParent = join(physicalHome, 'dev')

      const { cwd, scope } = personalUpdate(home, () => {
        mkdirSync(original, { recursive: true })
        mkdirSync(join(home, '.claude'))
        symlinkSync(original, claude, 'dir')
      })

      if (parent !== 'dev') renameSync(oldParent, newParent)
      if (leaf !== 'original') renameSync(restoredLeaf, newLeaf)

      const steps = [
        leaf === 'Original' &&
          `Rename ${shownPath(newLeaf)} to ${shownPath(restoredLeaf)}.`,
        parent === 'Dev' &&
          `Rename ${shownPath(newParent)} to ${shownPath(oldParent)}.`,
      ]
        .filter(Boolean)
        .join(' ')

      expectInstallStop(
        cwd,
        scope,
        `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install reaches a folder whose path spelling changed. ${steps} Then run atlas sync --scope user --home ${shellArgument(home)}.`,
      )

      if (leaf !== 'original') renameSync(newLeaf, restoredLeaf)
      if (parent !== 'dev') renameSync(newParent, oldParent)

      expectRecovered(cwd, scope, home)
    },
  )
}

homeTest.skipIf(lacksAccentRename)(
  'sync and doctor explain how to copy the spellings of an accent-only rename',
  () => {
    const home = homeFixture()
    const physicalHome = realpathSync(home)
    const claude = join(home, '.claude/skills')
    const recorded = join(physicalHome, composedName)
    const renamed = join(physicalHome, decomposedName)
    const target = join(recorded, 'skills')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(target, { recursive: true })
      mkdirSync(join(home, '.claude'))
      symlinkSync(target, claude, 'dir')
    })

    renameSync(recorded, renamed)
    expect(realpathSync(recorded)).toBe(renamed)
    expect(realpathSync(renamed)).toBe(renamed)

    expectInstallStop(
      cwd,
      scope,
      `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install reaches a folder whose path spelling changed. Rename ${shownPath(renamed)} to ${shownPath(recorded)}. Copy both paths from this message because the names differ only in how they encode accents. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
    )

    renameSync(renamed, recorded)
    expectRecovered(cwd, scope, home)
  },
)

homeTest.skipIf(keepsSpelling)(
  'sync names the host link when a file replaced its target in another spelling',
  () => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const recorded = join(realpathSync(home), 'original')
    const replacement = join(home, 'Original')
    const aside = join(home, 'aside')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(recorded)
      mkdirSync(join(home, '.claude'))
      symlinkSync(recorded, claude, 'dir')
    })

    renameSync(recorded, aside)
    writeFileSync(replacement, 'A file at the recorded target.\n')

    expectInstallStop(
      cwd,
      scope,
      `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(recorded)}.`,
    )

    rmSync(replacement)
    renameSync(aside, recorded)
    expectRecovered(cwd, scope, home)
  },
)

homeTest.skipIf(keepsSpelling)(
  'a personal removal names the renamed parent of a host link target',
  () => {
    const { cwd, home, scope, agents, claude } = personalCopy()
    const physicalHome = realpathSync(home)
    const recorded = join(physicalHome, '.agents')
    const renamed = join(physicalHome, '.Agents')

    renameSync(recorded, renamed)

    expectStops(
      cwd,
      scope,
      `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted removal reaches a folder whose path spelling changed. Rename ${shownPath(renamed)} to ${shownPath(recorded)}. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
    )

    renameSync(renamed, recorded)
    expectRestored(cwd, scope, join(agents, 'review-check'))
  },
)
