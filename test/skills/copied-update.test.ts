import { basename, dirname, join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { physicalPath } from '../../src/files/index.ts'
import {
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  pasteCommand as paste,
  powerShellTimeout,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test, directory } = homesSupport
const { fixture, localSkill, run, instructions, interrupt } = skillsSupport

// An update that stopped after it moved the old copy into staging/previous
// leaves that copy there. In a copy of the project, or on a volume that a
// remount gave a new device number, the staging folder is not the one the
// journal recorded. Sync then drops the journal and keeps the staging folder,
// and its advice says that previous holds the old copy and how to move it
// back. The staging folder stays without a delete command.
test(
  'sync says how to restore the previous copy from a staging folder it cannot prove it created',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
        exchange: () => false,
        rename(from, to) {
          require("node:fs").renameSync(from, to);
          if (require("node:path").basename(to) === "previous") process.exit(75);
        },
      })`,
    )

    const copied = join(directory('atlas-copied-'), 'copy')
    cpSync(cwd, copied, { recursive: true, verbatimSymlinks: true })
    writeFileSync(join(copied, 'review-check/SKILL.md'), instructions)
    const base = join(copied, '.agents/skills')

    const [stage] = readdirSync(base).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()
    const staging = join(base, stage!)
    const previous = join(staging, 'previous')
    const copy = join(base, 'review-check')
    const restore = folderMoveCommand(previous, copy)

    const sync = run(copied, 'sync')
    expect(sync.code).toBe(0)

    expect(sync.stderr).toContain(
      `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nIts "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted install.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${restore}\n`,
    )

    expect(sync.stderr).not.toContain(folderDeleteCommand(staging))

    // Sync installed the locked version at the copy's path, so the user
    // moves it aside before restoring the previous copy.
    expect(existsSync(copy)).toBe(true)
    renameSync(copy, join(copied, 'installed-by-sync'))
    paste(restore, copied)
    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(existsSync(previous)).toBe(false)
    expect(existsSync(staging)).toBe(true)
  },
  powerShellTimeout,
)

// The same update stopped right after its first rename, and the staging
// folder was replaced with a copy of itself. Sync drops the journal, and
// doctor gives the advice sync gives for that staging folder, which names
// the previous folder and the command that moves it back.
function replacedUpdateStaging(trim: (previous: string) => void) {
  const cwd = fixture()
  const source = localSkill(cwd)
  writeFileSync(join(source, 'notes.md'), 'Notes.\n')
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        require("node:fs").renameSync(from, to);
        process.exit(75);
      },
    })`,
  )

  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const staging = join(base, stage!)
  const previous = join(staging, 'previous')
  expect(existsSync(join(previous, 'notes.md'))).toBe(true)
  cpSync(staging, `${staging}-copy`, { recursive: true })
  rmSync(staging, { recursive: true })
  renameSync(`${staging}-copy`, staging)
  trim(previous)

  return { cwd, staging, previous, copy: join(base, 'review-check') }
}

// Doctor prints sync's advice after its own line about the dropped record.
function expectDoctorAdvice(cwd: string, staging: string): string {
  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.code).toBe(0)
  const reason = `${shownPath(staging)} because Atlas cannot show that it created it.`
  expect(preview.stderr).toContain(reason)

  const advice = preview.stderr.slice(
    preview.stderr.indexOf(reason) + reason.length,
  )

  expect(run(cwd, 'doctor').stdout).toContain(
    `atlas sync drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.${advice}`,
  )

  return advice
}

test('doctor gives the restore command that sync gives for a copied update staging folder', () => {
  const { cwd, staging, previous, copy } = replacedUpdateStaging(() => {})
  const advice = expectDoctorAdvice(cwd, staging)
  expect(advice).not.toContain(folderDeleteCommand(staging))

  expect(advice).toContain(
    `Its "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted install.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${folderMoveCommand(previous, copy)}\n`,
  )
})

const caseProbe = fixture()
writeFileSync(join(caseProbe, 'probe'), '')
const ignoresCase = existsSync(join(caseProbe, 'PROBE'))

test.skipIf(!ignoresCase)(
  'doctor and sync give restore advice for a copied staging folder after a host folder rename in case',
  () => {
    const { cwd, staging, copy } = replacedUpdateStaging(() => {})
    const base = dirname(staging)
    const moved = join(cwd, 'skills-aside')
    const renamed = join(cwd, '.agents/SKILLS')
    renameSync(base, moved)
    renameSync(moved, renamed)

    const renamedStaging = join(renamed, basename(staging))
    const previous = join(renamedStaging, 'previous')

    const restore = folderMoveCommand(
      physicalPath(join(staging, 'previous')),
      physicalPath(copy),
    )

    const advice = `Its "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted install.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${restore}`

    const doctor = run(cwd, 'doctor').stdout
    expect(doctor).toContain(advice)
    expect(doctor).not.toContain(folderDeleteCommand(physicalPath(staging)))

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain(advice)

    expect(sync.stderr).not.toContain(
      folderDeleteCommand(physicalPath(staging)),
    )

    expect(readFileSync(join(previous, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test.skipIf(!ignoresCase)(
  'doctor and sync give restore advice when only the copied staging folder is renamed in case',
  () => {
    const { cwd, staging, copy } = replacedUpdateStaging(() => {})
    const moved = join(cwd, 'staging-aside')

    const renamed = join(
      dirname(staging),
      basename(staging).replace('review-check', 'REVIEW-CHECK'),
    )

    renameSync(staging, moved)
    renameSync(moved, renamed)

    const previous = join(renamed, 'previous')

    const restore = folderMoveCommand(
      physicalPath(join(staging, 'previous')),
      physicalPath(copy),
    )

    const advice = `Its "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted install.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${restore}`

    const doctor = run(cwd, 'doctor').stdout
    expect(doctor).toContain(advice)
    expect(doctor).not.toContain(folderDeleteCommand(physicalPath(staging)))

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain(advice)

    expect(sync.stderr).not.toContain(
      folderDeleteCommand(physicalPath(staging)),
    )

    expect(readFileSync(join(previous, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test.each(['changed', 'partial', 'extra file', 'empty'] as const)(
  'doctor and sync give safe advice for a copied update with %s backup contents',
  (kind) => {
    const { cwd, staging, previous, copy } = replacedUpdateStaging(
      (previous) => {
        if (kind === 'changed')
          writeFileSync(
            join(previous, 'SKILL.md'),
            instructions + '\nEdited.\n',
          )
        if (kind === 'partial') rmSync(join(previous, 'notes.md'))
        if (kind === 'extra file')
          writeFileSync(join(previous, '.DS_Store'), '')

        if (kind === 'empty') {
          rmSync(previous, { recursive: true })
          mkdirSync(previous)
        }
      },
    )

    const contents = readdirSync(previous)
    const syncAdvice = expectDoctorAdvice(cwd, staging)
    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain(syncAdvice.trim())
    expect(readdirSync(previous)).toEqual(contents)

    if (kind === 'empty') {
      expect(syncAdvice).toContain('Atlas prints no delete command for it.')

      expect(syncAdvice).not.toContain(folderDeleteCommand(staging))

      return
    }

    expect(readFileSync(join(previous, 'SKILL.md'), 'utf8')).toContain(
      instructions,
    )

    expect(syncAdvice).not.toContain(folderDeleteCommand(staging))
    expect(sync.stderr).not.toContain(folderDeleteCommand(staging))
    expect(syncAdvice).not.toContain('To restore the copy')

    expect(syncAdvice).toContain(
      kind === 'partial'
        ? `Its "previous" folder may hold part of the skill copy that was at ${shownPath(copy)}. Atlas prints no command to move it back or delete the staging folder.`
        : 'This folder may hold a skill copy.',
    )
  },
)

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'doctor and sync withhold delete advice for an unreadable previous folder',
  () => {
    const { cwd, staging, previous } = replacedUpdateStaging(() => {})
    const copy = join(previous, 'SKILL.md')
    const before = readFileSync(copy)

    withoutAccess(previous, () => {
      const advice = expectDoctorAdvice(cwd, staging)

      expect(advice).toContain(
        'Atlas cannot read what it holds, so Atlas gives no command that deletes it.',
      )

      expect(advice).not.toContain(folderDeleteCommand(staging))
      expect(advice).not.toContain('To restore the copy')

      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(0)
      expect(sync.stderr).toContain(advice.trim())
    })

    expect(readFileSync(copy)).toEqual(before)
  },
)
