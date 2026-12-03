import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { physicalPath } from '../../src/files/index.ts'
import {
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

// A project or profile copied while a removal journal waits for recovery
// carries the journal and its staging folder. The copied folder is not the
// one this machine created, so recovery drops the journal and leaves the
// copied folder unless it is empty. The next command then runs normally.
const { test, directory } = homesSupport

const { fixture, homeFixture, localSkill, interrupt } = skillsSupport

const { expectNoOutput, success, successWithWarnings } = skillsSupport

function stagingFolders(home: string) {
  const base = join(home, '.agents/skills')

  return existsSync(base)
    ? readdirSync(base).filter((name) => name.startsWith('.atlas-staging-'))
    : []
}

test.each([
  ['project', false, 'afterWrite'],
  ['project', false, 'afterRemove'],
  ['personal profile', true, 'afterWrite'],
  ['personal profile', true, 'afterRemove'],
])(
  'a copied %s with a pending removal journal runs normally (user: %s, %s)',
  (_, user, hook) => {
    const cwd = fixture()
    const home = user ? homeFixture() : cwd

    const scope = (folder: string) =>
      user ? ['--scope', 'user', '--home', folder] : []

    localSkill(cwd)
    success(cwd, 'init', ...scope(home))

    success(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      ...scope(home),
    )

    const options = user
      ? `{ scope: "user", home: ${JSON.stringify(home)} }`
      : '{ scope: "project" }'

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", ${options}, { ${hook}: () => process.exit(75) })`,
      home,
    )

    const copied = join(directory('atlas-copied-'), 'copy')
    cpSync(home, copied, { recursive: true, verbatimSymlinks: true })
    const copiedCwd = user ? cwd : copied
    const [stage] = stagingFolders(copied)
    expect(stage).toBeDefined()
    const staging = join(copied, '.agents/skills', stage!)
    const moved = hook === 'afterRemove'

    const syncCommand = user
      ? `atlas sync --scope user --home ${shellArgument(copied)}`
      : 'atlas sync'

    const doctor = success(copiedCwd, 'doctor', ...scope(copied))
    expectNoOutput(doctor, 'to recover it')

    expect(doctor.stdout).toContain(
      'Skill staging directory belongs to a recorded removal that this machine did not start, as in a copied project or profile.',
    )

    // Doctor gives the advice sync gives for the staging folder below.
    expect(doctor.stdout).toContain(
      moved
        ? `${syncCommand} drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\nIts "previous" folder may hold part of the skill copy that was at ${shownPath(join(copied, '.agents/skills/review-check'))}. Atlas prints no command to move it back or delete the staging folder.`
        : `${syncCommand} drops this record and removes this empty folder.`,
    )

    expect(doctor.stdout).not.toContain(folderDeleteCommand(staging))

    const sync = successWithWarnings(copiedCwd, 'sync', ...scope(copied))

    expect(moved ? sync.stderr : sync.stdout).toContain(
      `Discarded the record of an interrupted removal of skill copy at ${shownPath(join(copied, '.agents/skills/review-check'))} because its staging folder is not the one this machine created, as in a copied project or profile.`,
    )

    if (moved) {
      // The removal stopped after it deleted a file of the copy it moved
      // aside, so previous holds only part of it. The advice says so, gives
      // no command that moves it back or deletes the staging folder.
      const copy = join(copied, '.agents/skills/review-check')
      const remove = folderDeleteCommand(staging)

      expect(sync.stderr).toContain(
        `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nIts "previous" folder may hold part of the skill copy that was at ${shownPath(copy)}. Atlas prints no command to move it back or delete the staging folder.`,
      )

      expect(existsSync(staging)).toBe(true)
      expect(sync.stderr).not.toContain(remove)
    } else {
      expect(sync.stdout).toContain('Removed its empty staging folder.')
      expect(existsSync(staging)).toBe(false)
    }

    expect(readdirSync(join(copied, '.atlas/skill-removals'))).toEqual([])
    success(copiedCwd, 'sync', ...scope(copied))

    expectNoOutput(
      success(copiedCwd, 'doctor', ...scope(copied)),
      'Recorded skill',
    )

    // The original keeps its journal and recovers on its own.
    expect(success(cwd, 'sync', ...scope(home)).stdout).toContain(
      'Finished interrupted removal',
    )
  },
)

const caseProbe = fixture()
const probe = join(caseProbe, 'probe')
mkdirSync(probe)
const ignoresCase = existsSync(join(caseProbe, 'PROBE'))

test.skipIf(!ignoresCase)(
  'doctor and sync give restore advice for a copied removal after a host folder rename in case',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

    interrupt(
      cwd,
      'removeSkill(process.cwd(), "review-check", { scope: "project" }, { afterWrite: () => process.exit(75) })',
    )

    // Move the old copy into staging as removal does before deleting files.
    // Copy that interrupted project, then change only the host folder case.
    const [stage] = stagingFolders(cwd)

    if (stage === undefined) throw new Error('Expected an interrupted removal')

    const base = join(cwd, '.agents/skills')
    renameSync(join(base, 'review-check'), join(base, stage, 'previous'))
    const copied = join(directory('atlas-copied-'), 'copy')
    cpSync(cwd, copied, { recursive: true, verbatimSymlinks: true })
    const moved = join(copied, 'skills-aside')
    const renamed = join(copied, '.agents/SKILLS')
    renameSync(join(copied, '.agents/skills'), moved)
    renameSync(moved, renamed)

    const target = join(copied, '.agents/skills/review-check')
    const copy = shownPath(target)
    const staging = join(renamed, stage)
    const previous = join(staging, 'previous')
    const recordedStaging = join(copied, '.agents/skills', stage)

    const restore = folderMoveCommand(
      physicalPath(join(recordedStaging, 'previous')),
      physicalPath(target),
    )

    const remove = folderDeleteCommand(physicalPath(recordedStaging))
    const advice = `Its "previous" folder holds the skill copy that was at ${copy} before the interrupted removal.\nMove any folder at ${copy} aside first. To restore the copy, run:\n  ${restore}`

    const doctor = success(copied, 'doctor').stdout
    expect(doctor).toContain(advice)
    expect(doctor).not.toContain(remove)
    const sync = successWithWarnings(copied, 'sync').stderr
    expect(sync).toContain(advice)
    expect(sync).not.toContain(remove)

    expect(readFileSync(join(previous, 'SKILL.md'), 'utf8')).toBe(
      skillsSupport.instructions,
    )

    expect(readdirSync(join(copied, '.atlas/skill-removals'))).toEqual([])
  },
)

// An install journal that a copied project or profile carries names a
// staging folder this machine did not create, as a copied removal journal
// does. Recovery drops it the same way: it removes the copied staging folder
// while it is empty and otherwise leaves it with the command that deletes it.
test.each([
  ['project', false, false],
  ['project', false, true],
  ['personal profile', true, false],
  ['personal profile', true, true],
])(
  'a copied %s with a pending install journal runs normally (user: %s, empty: %s)',
  (_, user, empty) => {
    const cwd = fixture()
    const home = user ? homeFixture() : cwd

    const scope = (folder: string) =>
      user ? ['--scope', 'user', '--home', folder] : []

    localSkill(cwd)
    success(cwd, 'init', ...scope(home))

    const options = user
      ? `{ scope: "user", home: ${JSON.stringify(home)}, hosts: ["codex"] }`
      : '{ scope: "project", hosts: ["codex"] }'

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, { afterStagedFile: () => process.exit(75) })`,
      home,
    )

    const copied = join(directory('atlas-copied-'), 'copy')
    cpSync(home, copied, { recursive: true, verbatimSymlinks: true })
    const copiedCwd = user ? cwd : copied
    const [stage] = stagingFolders(copied)
    expect(stage).toBeDefined()
    const staging = join(copied, '.agents/skills', stage!)

    // A kill right after the journal recorded its staging folder leaves the
    // folder empty.
    if (empty) rmSync(join(staging, 'staged'), { recursive: true })

    const syncCommand = user
      ? `atlas sync --scope user --home ${shellArgument(copied)}`
      : 'atlas sync'

    const doctor = success(copiedCwd, 'doctor', ...scope(copied))
    expectNoOutput(doctor, 'to recover it')

    expect(doctor.stdout).toContain(
      `Recorded skill install names a staging folder that this machine did not create, as in a copied project or profile. ${syncCommand} drops this record and leaves the skill copy as it is.`,
    )

    expect(doctor.stdout).toContain(
      'Skill staging directory belongs to a recorded install that this machine did not start, as in a copied project or profile.',
    )

    expect(doctor.stdout).toContain(
      empty
        ? `${syncCommand} drops this record and removes this empty folder.`
        : `${syncCommand} drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\nAtlas prints no delete command for it.`,
    )

    const sync = successWithWarnings(copiedCwd, 'sync', ...scope(copied))

    expect(empty ? sync.stdout : sync.stderr).toContain(
      `Discarded the record of an interrupted install at ${shownPath(join(copied, '.agents/skills/review-check'))} because its staging folder is not the one this machine created, as in a copied project or profile.`,
    )

    if (empty) {
      expect(sync.stdout).toContain('Removed its empty staging folder.')
      expect(existsSync(staging)).toBe(false)
    } else {
      expect(sync.stderr).toContain(
        `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nAtlas prints no delete command for it.`,
      )

      expect(existsSync(staging)).toBe(true)
    }

    expect(doctor.stdout).not.toContain(folderDeleteCommand(staging))
    expect(sync.stderr).not.toContain(folderDeleteCommand(staging))
    expect(readdirSync(join(copied, '.atlas/skill-transactions'))).toEqual([])
    success(copiedCwd, 'sync', ...scope(copied))

    expectNoOutput(
      success(copiedCwd, 'doctor', ...scope(copied)),
      'Recorded skill',
    )

    // The original keeps its journal and recovers on its own.
    expectNoOutput(success(cwd, 'sync', ...scope(home)), 'this machine created')

    expect(stagingFolders(home)).toEqual([])
  },
)
