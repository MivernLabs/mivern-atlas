import { basename, dirname, join } from 'node:path'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, interrupt, interruptRemoval, instructions } =
  skillsSupport

const prefix = '.atlas-staging-'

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

// An update of review-check that stopped after it moved the copy into its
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

// The only staging folder in .agents/skills.
function onlyStaging(cwd: string) {
  const base = join(cwd, '.agents/skills')
  const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
  expect(stage).toBeDefined()

  return join(base, stage!)
}

// The only journal in folder, with its path.
function onlyJournal(folder: string) {
  const [name] = readdirSync(folder)
  expect(name).toBeDefined()

  return { name: name!, path: join(folder, name!) }
}

function expectNoDeletion(doctor: string) {
  expect(doctor).not.toContain('left from an interrupted run')
  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')
}

// The staging folder holds the only copy in previous, and its name ends in
// the id that the record's file name gives.
test('doctor prints no delete command for the staging folder of a record it cannot read', () => {
  const { cwd, staging } = interruptedUpdate()
  expect(existsSync(join(staging, 'previous/SKILL.md'))).toBe(true)
  const journal = onlyJournal(join(cwd, '.atlas/skill-transactions'))
  const record = JSON.parse(readFileSync(journal.path, 'utf8'))
  writeFileSync(journal.path, JSON.stringify({ ...record, name: 'Not A Name' }))

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Cannot verify skill transaction record')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `This staging folder belongs to skill install record .atlas/skill-transactions/${journal.name}. Atlas cannot read that record. The folder may hold the skill copy. Atlas prints no command to delete the folder.`,
  )

  expectNoDeletion(doctor.stdout)
})

const inspections: [string, () => { cwd: string; staging: string }][] = [
  [
    'a first install stopped after it staged a file',
    () => {
      const cwd = fixture()
      localSkill(cwd)
      expect(run(cwd, 'init').code).toBe(0)

      interrupt(
        cwd,
        'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
      )

      return { cwd, staging: onlyStaging(cwd) }
    },
  ],
  ['an update stopped after it moved the copy aside', interruptedUpdate],
]

for (const [name, interrupted] of inspections)
  test(`doctor stops on a record whose inspection fails, for ${name}`, () => {
    const { cwd, staging } = interrupted()
    writeFileSync(join(staging, 'unexpected.md'), 'Unexpected.\n')
    const message = 'Unexpected or modified content in skill transaction'

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(message)

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)

    expect(doctor.stdout).toContain(
      `Recorded skill install stops atlas sync. ${message}`,
    )

    expect(doctor.stdout).not.toContain('to recover it')
    expect(doctor.stdout).not.toContain('is missing from its recorded')
    expectNoDeletion(doctor.stdout)
  })

// The user copied a removal record that names the same staging folder into
// the install folder. Sync stops on the copy, which is in the wrong folder,
// and drops the removal record, so the staging folder stays for the copy.
test('doctor keeps the advice of a stopping record that shares its staging folder with a dropped one', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterStaging')
  const staging = onlyStaging(cwd)
  writeFileSync(join(staging, 'notes.md'), 'Notes.\n')
  const removal = onlyJournal(join(cwd, '.atlas/skill-removals'))
  const installs = join(cwd, '.atlas/skill-transactions')
  mkdirSync(installs, { recursive: true })
  copyFileSync(removal.path, join(installs, removal.name))

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('is in the wrong folder')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    'Skill staging directory belongs to a recorded install that atlas sync cannot recover yet.',
  )

  expect(doctor.stdout).not.toContain(
    'drops this record and leaves this folder',
  )

  expectNoDeletion(doctor.stdout)
})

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

  expect(doctor.stdout).not.toContain('rm -r')
  expect(doctor.stdout).not.toContain('Remove-Item')
  expect(doctor.stdout).not.toContain(folderDeleteCommand(renamed))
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

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill removal record .atlas/skill-removals/${journal.name}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expect(doctor.stdout).not.toContain('rm -r')
  expect(doctor.stdout).not.toContain('Remove-Item')
  expect(doctor.stdout).not.toContain(folderDeleteCommand(renamed))
})

// Matching by id withholds the delete command only for folders ending in a
// record's id, not for unrelated leftover staging folders.
test('doctor still prints a delete command for a staging folder with another id beside a readable record', () => {
  const { cwd, staging } = interruptedUpdate()

  const other = join(
    dirname(staging),
    `${prefix}other.11111111-1111-4111-8111-111111111111`,
  )

  mkdirSync(other)
  writeFileSync(join(other, 'notes.md'), 'Notes.\n')

  const doctor = run(cwd, 'doctor')
  expect(doctor.stdout).toContain(folderDeleteCommand(other))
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

  expect(doctor.stdout).not.toContain('rm -r')
  expect(doctor.stdout).not.toContain('Remove-Item')
  expect(doctor.stdout).not.toContain(folderDeleteCommand(renamed))
})
