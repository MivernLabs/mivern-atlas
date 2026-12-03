import { basename, dirname, join } from 'node:path'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, interrupt, interruptRemoval, instructions } =
  skillsSupport

const prefix = '.atlas-staging-'

// Root reads every file, and Windows tests use icacls via withoutAccess.
const skipAccess = process.getuid?.() === 0

// Whether this disk finds a file under a name in another case.
function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

const ignoresCase = caseInsensitiveDisk()

// A project with review-check installed for Codex.
function installed() {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  return { cwd, source }
}

// An update of review-check that stopped after moving the old copy into its
// staging folder's previous folder, with that staging folder's path.
function interruptedUpdate() {
  const { cwd, source } = installed()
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

  return { cwd, staging: onlyStaging(cwd) }
}

function onlyStaging(cwd: string) {
  const base = join(cwd, '.agents/skills')
  const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
  expect(stage).toBeDefined()

  return join(base, stage!)
}

function onlyJournal(folder: string) {
  const [name] = readdirSync(folder)
  expect(name).toBeDefined()

  return { name: name!, path: join(folder, name!) }
}

function expectNoDelete(doctor: string, folder: string) {
  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')
  expect(doctor).not.toContain(folderDeleteCommand(folder))
}

// A staging folder whose path no longer matches its readable install record,
// such as after a rename in letter case on a case-sensitive volume, still
// ends in that record's id and can hold the only copy in previous.
test('doctor prints no delete command for a staging folder whose name ends in a readable install record id', () => {
  const { cwd, staging } = interruptedUpdate()
  expect(existsSync(join(staging, 'previous/SKILL.md'))).toBe(true)
  const journal = onlyJournal(join(cwd, '.atlas/skill-transactions'))
  const id = basename(journal.name, '.json')
  const renamed = join(dirname(staging), `${prefix}Renamed.${id.toUpperCase()}`)
  renameSync(staging, renamed)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Unexpected or modified content')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record .atlas/skill-transactions/${journal.name}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, renamed)
})

// The install record file was renamed to another valid id, so its file name
// no longer carries the staging folder's id, while its recorded staging path
// still does. Doctor matches the renamed folder by that staging-path id.
test('doctor prints no delete command for a staging folder matching a readable record by its recorded staging path id', () => {
  const { cwd, staging } = interruptedUpdate()
  const records = join(cwd, '.atlas/skill-transactions')
  const journal = onlyJournal(records)
  const id = basename(journal.name, '.json')
  const otherName = '11111111-1111-4111-8111-111111111111.json'
  renameSync(journal.path, join(records, otherName))
  const renamed = join(dirname(staging), `${prefix}Renamed.${id.toUpperCase()}`)
  renameSync(staging, renamed)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record .atlas/skill-transactions/${otherName}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, renamed)
})

// A removal record whose staging folder moved away does not stop sync, so
// doctor still withholds the delete command by matching the record's id.
test('doctor prints no delete command for a staging folder whose name ends in a readable removal record id', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterRemove')
  const staging = onlyStaging(cwd)
  const journal = onlyJournal(join(cwd, '.atlas/skill-removals'))
  const id = basename(journal.name, '.json')
  const renamed = join(dirname(staging), `${prefix}Renamed.${id.toUpperCase()}`)
  renameSync(staging, renamed)
  expect(existsSync(join(renamed, 'previous'))).toBe(true)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill removal record .atlas/skill-removals/${journal.name}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, renamed)
})

// Matching by id ties only folders ending in a record's id to that record.
// An unrelated leftover staging folder gets the unrecorded-folder advice.
test('doctor treats a staging folder with another id beside a readable record as unrecorded', () => {
  const { cwd, staging } = interruptedUpdate()

  const other = join(
    dirname(staging),
    `${prefix}other.11111111-1111-4111-8111-111111111111`,
  )

  mkdirSync(join(other, 'staged'), { recursive: true })
  writeFileSync(join(other, 'staged/notes.md'), 'Notes.\n')

  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).toContain(
    'This folder may hold a skill copy. Atlas prints no command to delete this folder.',
  )

  expect(doctor.stdout).not.toContain("This folder's name ends in the id")
  expectNoDelete(doctor.stdout, other)
})

// An empty staging folder holds no skill copy, so doctor keeps its delete
// command even when its name ends in a readable record's id.
test('doctor keeps the delete command for an empty staging folder whose name ends in a readable record id', () => {
  const { cwd, staging } = interruptedUpdate()
  const journal = onlyJournal(join(cwd, '.atlas/skill-transactions'))
  const id = basename(journal.name, '.json')
  const empty = join(dirname(staging), `${prefix}empty.${id}`)
  mkdirSync(empty)

  const doctor = run(cwd, 'doctor')
  expect(doctor.stdout).toContain(folderDeleteCommand(empty))
  expect(doctor.stdout).not.toContain('The folder may hold the skill copy.')
})

// Two readable records share one id, one stopping sync and one dropped, and
// the staging folder no longer sits at the recorded path. The stopping
// record decides which record doctor names.
test('doctor names the stopping readable record when two records share a renamed staging folder id', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterStaging')
  const staging = onlyStaging(cwd)
  writeFileSync(join(staging, 'notes.md'), 'Notes.\n')
  const removal = onlyJournal(join(cwd, '.atlas/skill-removals'))
  const installs = join(cwd, '.atlas/skill-transactions')
  mkdirSync(installs, { recursive: true })
  copyFileSync(removal.path, join(installs, removal.name))
  const id = basename(removal.name, '.json')
  const renamed = join(dirname(staging), `${prefix}Renamed.${id.toUpperCase()}`)
  renameSync(staging, renamed)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record .atlas/skill-transactions/${removal.name}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, renamed)
})

// An unreadable record whose file name carries its UUID in capital letters
// still stops sync and withholds the delete command for the renamed staging
// folder holding previous. Restoring the file name, access and folder name
// lets sync finish recovery.
test.skipIf(skipAccess)(
  'doctor prints no delete command for a staging folder matching an unreadable record with an uppercase id',
  () => {
    const { cwd, staging } = interruptedUpdate()
    expect(existsSync(join(staging, 'previous/SKILL.md'))).toBe(true)
    const records = join(cwd, '.atlas/skill-transactions')
    const journal = onlyJournal(records)
    const id = basename(journal.name, '.json')
    const upperName = `${id.toUpperCase()}.json`
    const upperRecord = join(records, upperName)
    renameSync(journal.path, upperRecord)

    const renamed = join(
      dirname(staging),
      `${prefix}Renamed.${id.toUpperCase()}`,
    )

    renameSync(staging, renamed)

    withoutAccess(upperRecord, () => {
      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(1)
      expect(sync.stderr).toContain('Invalid skill transaction name')

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(1)
      expect(doctor.stdout).toContain('Invalid skill transaction name')

      expect(doctor.stdout).toContain(
        `This staging folder belongs to skill install record .atlas/skill-transactions/${upperName}. Atlas cannot verify that record. The folder may hold the skill copy. Atlas prints no command to delete the folder.`,
      )

      expectNoDelete(doctor.stdout, renamed)
    })

    renameSync(upperRecord, journal.path)
    renameSync(renamed, staging)
    expect(run(cwd, 'sync').code).toBe(0)

    expect(existsSync(join(cwd, '.agents/skills/review-check/SKILL.md'))).toBe(
      true,
    )
  },
)

// On a disk that reads case, an update stopped after moving the old copy
// into previous, and the staging folder was renamed only in letter case.
// Sync stops on the record, and doctor prints no delete command for the
// renamed folder because its name ends in that record's id.
test.skipIf(ignoresCase)(
  'doctor prints no delete command for a case-renamed staging folder holding previous on a case-sensitive disk',
  () => {
    const { cwd, staging } = interruptedUpdate()
    const base = dirname(staging)
    const stage = basename(staging)
    const renamed = join(base, stage.replace('review-check', 'Review-Check'))
    renameSync(staging, renamed)
    expect(existsSync(join(renamed, 'previous/SKILL.md'))).toBe(true)

    const journal = onlyJournal(join(cwd, '.atlas/skill-transactions'))

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain('Unexpected or modified content')

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

    expect(doctor.stdout).toContain(
      `This folder's name ends in the id of skill install record .atlas/skill-transactions/${journal.name}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
    )

    expectNoDelete(doctor.stdout, renamed)
  },
)
