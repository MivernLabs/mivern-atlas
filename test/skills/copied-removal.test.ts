import { join } from 'node:path'
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import {
  paste as pastePosix,
  pastePowerShell,
  powerShellTimeout,
} from '../git/delete-command/support.ts'

// A project or profile copied while a removal journal waits for recovery
// carries the journal and its staging folder. The copied folder is not the
// one this machine created, so recovery drops the journal and leaves the
// copied folder unless it is empty. The next command then runs normally.
const { test, directory } = homesSupport

// Runs a printed command as a user pastes it into the platform's shell.
const paste = (command: string, cwd: string) =>
  process.platform === 'win32'
    ? pastePowerShell(command, cwd)
    : pastePosix(command, cwd)

const { fixture, homeFixture, localSkill, run, interrupt } = skillsSupport

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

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

    const doctor = success(copiedCwd, 'doctor', ...scope(copied))
    expect(doctor).not.toContain('Run atlas sync to recover it')

    expect(doctor).toContain(
      'Skill staging directory belongs to a recorded removal that this machine did not start, as in a copied project or profile.',
    )

    expect(doctor).toContain(
      moved
        ? `atlas sync drops the record and leaves this folder.\nTo delete it, run:\n  ${folderDeleteCommand(staging)}`
        : 'atlas sync drops the record and removes this empty folder.',
    )

    const sync = success(copiedCwd, 'sync', ...scope(copied))

    expect(sync).toContain(
      `Discarded the record of an interrupted removal of skill copy at ${shownPath(join(copied, '.agents/skills/review-check'))} because its staging folder is not the one this machine created, as in a copied project or profile.`,
    )

    if (moved) {
      // The staging folder holds the copy the removal moved aside, and the
      // advice says how to move it back before it says how to delete the
      // staging folder.
      const copy = join(copied, '.agents/skills/review-check')
      const previous = join(staging, 'previous')
      const restore = folderMoveCommand(previous, copy)
      const remove = folderDeleteCommand(staging)

      expect(sync).toContain(
        `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nIts "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted command.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${restore}\nTo delete the staging folder, run:\n  ${remove}`,
      )

      expect(existsSync(staging)).toBe(true)
      // The interrupted removal may have deleted some files of the copy.
      paste(restore, copiedCwd)
      expect(existsSync(previous)).toBe(false)
      expect(existsSync(copy)).toBe(true)
      paste(remove, copiedCwd)
      expect(existsSync(staging)).toBe(false)
    } else {
      expect(sync).toContain('Removed its empty staging folder.')
      expect(existsSync(staging)).toBe(false)
    }

    expect(readdirSync(join(copied, '.atlas/skill-removals'))).toEqual([])
    success(copiedCwd, 'sync', ...scope(copied))

    expect(success(copiedCwd, 'doctor', ...scope(copied))).not.toContain(
      'Recorded skill',
    )

    // The original keeps its journal and recovers on its own.
    expect(success(cwd, 'sync', ...scope(home))).toContain(
      'Finished interrupted removal',
    )
  },
  powerShellTimeout,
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
      `installSkill(process.cwd(), "./review-check", ${options}, undefined, { afterStagedFile: () => process.exit(75) })`,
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

    const doctor = success(copiedCwd, 'doctor', ...scope(copied))
    expect(doctor).not.toContain('Run atlas sync to recover it')

    expect(doctor).toContain(
      'Recorded skill install names a staging folder that this machine did not create, as in a copied project or profile. atlas sync drops the record and leaves the skill copy as it is.',
    )

    expect(doctor).toContain(
      'Skill staging directory belongs to a recorded install that this machine did not start, as in a copied project or profile.',
    )

    expect(doctor).toContain(
      empty
        ? 'atlas sync drops the record and removes this empty folder.'
        : `atlas sync drops the record and leaves this folder.\nTo delete it, run:\n  ${folderDeleteCommand(staging)}`,
    )

    const sync = success(copiedCwd, 'sync', ...scope(copied))

    expect(sync).toContain(
      `Discarded the record of an interrupted install at ${shownPath(join(copied, '.agents/skills/review-check'))} because its staging folder is not the one this machine created, as in a copied project or profile.`,
    )

    if (empty) {
      expect(sync).toContain('Removed its empty staging folder.')
      expect(existsSync(staging)).toBe(false)
    } else {
      expect(sync).toContain(
        `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nTo delete it, run:\n  ${folderDeleteCommand(staging)}`,
      )

      expect(existsSync(staging)).toBe(true)
    }

    expect(readdirSync(join(copied, '.atlas/skill-transactions'))).toEqual([])
    success(copiedCwd, 'sync', ...scope(copied))

    expect(success(copiedCwd, 'doctor', ...scope(copied))).not.toContain(
      'Recorded skill',
    )

    // The original keeps its journal and recovers on its own.
    expect(success(cwd, 'sync', ...scope(home))).not.toContain(
      'this machine created',
    )

    expect(stagingFolders(home)).toEqual([])
  },
)
