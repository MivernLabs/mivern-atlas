import { join } from 'node:path'
import {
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

// The only journal in folder, with its path.
function onlyJournal(folder: string) {
  const [name] = readdirSync(folder)
  expect(name).toBeDefined()
  const path = join(folder, name!)

  return { name: name!, path, journal: JSON.parse(readFileSync(path, 'utf8')) }
}

// Sync stops on the journal with message, and doctor fails on the journal's
// line with the same message. The staging folder then belongs to that
// journal, so doctor prints no delete command for it.
function expectSameStop(cwd: string, kind: string, message: string) {
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toMatch(
    new RegExp(`✗ .*\\n?.*Recorded skill ${kind} stops atlas sync\\. `),
  )

  expect(doctor.stdout).toContain(message)
  expect(doctor.stdout).not.toContain('drops this record')
  expect(doctor.stdout).not.toContain('left from an interrupted run')
  expect(doctor.stdout).not.toContain('rm -r')
  expect(doctor.stdout).not.toContain('Remove-Item')
}

const edits: [string, (journal: Record<string, unknown>) => void][] = [
  [
    'staging',
    (journal) => {
      journal.staging = '.agents/skills/.atlas-staging-edited'
    },
  ],
  [
    'backup',
    (journal) => {
      journal.backup = '.agents/skills/elsewhere'
    },
  ],
]

for (const [field, edit] of edits)
  test(`doctor stops on a removal journal whose ${field} field was edited`, () => {
    const { cwd } = installed()
    interruptRemoval(cwd, 'afterStaging')
    const { path, journal } = onlyJournal(join(cwd, '.atlas/skill-removals'))
    edit(journal)
    writeFileSync(path, JSON.stringify(journal))

    expectSameStop(cwd, 'removal', 'Unexpected paths in skill transaction')
  })

test('doctor stops on a journal with an invalid name', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterStaging')
  const folder = join(cwd, '.atlas/skill-removals')
  const { path } = onlyJournal(folder)
  renameSync(path, join(folder, 'edited.json'))

  expectSameStop(cwd, 'removal', 'Invalid skill transaction name')
})

test('doctor stops on a removal journal in the install journal folder', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterStaging')
  const { name, path } = onlyJournal(join(cwd, '.atlas/skill-removals'))
  mkdirSync(join(cwd, '.atlas/skill-transactions'), { recursive: true })
  renameSync(path, join(cwd, '.atlas/skill-transactions', name))

  expectSameStop(cwd, 'install', 'is in the wrong folder')
})

// Doctor cannot tell which staging folder an unreadable journal names, so
// this test checks only the journal's line.
test('doctor stops on a journal that Atlas cannot verify', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterStaging')
  const { path, journal } = onlyJournal(join(cwd, '.atlas/skill-removals'))
  writeFileSync(path, JSON.stringify({ ...journal, name: 'Not A Name' }))
  const message = 'Cannot verify skill transaction record'

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill removal stops atlas sync. ${message}`,
  )
})

// An update of review-check that stopped after it moved the copy into its
// staging folder's previous folder.
function interruptedUpdate(cwd: string) {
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
}

// Two updates stopped after each moved the copy into its own staging
// folder. The user set the first journal aside while sync installed the
// copy again, then put it back. Both journals hold a backup of the same
// copy, so sync stops on the second.
test('doctor stops on a second journal that holds a backup of the same copy', () => {
  const { cwd, source } = installed()
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nVersion two.\n')
  interruptedUpdate(cwd)

  const journals = join(cwd, '.atlas/skill-transactions')
  const first = onlyJournal(journals)
  const aside = join(cwd, 'journal-aside.json')
  renameSync(first.path, aside)

  const restored = run(cwd, 'sync')
  expect(restored.code).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nVersion three.\n')
  interruptedUpdate(cwd)
  renameSync(aside, first.path)
  expect(readdirSync(journals)).toHaveLength(2)

  const message = 'Multiple interrupted backups exist for'
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain('Recorded skill install stops atlas sync. ')
  expect(doctor.stdout).toContain(message)

  // Sync stops before it recovers the first journal too, so doctor does not
  // tell the user to run sync for its staging folder.
  expect(doctor.stdout).toMatch(
    /atlas sync stops at \.atlas\/skill-transactions\/[0-9a-f-]+\.json first\. After you fix it, atlas sync recovers it\./,
  )

  expect(doctor.stdout).not.toContain('to recover it.')
  expect(doctor.stdout).not.toContain('rm -r')
  expect(doctor.stdout).not.toContain('Remove-Item')
})

// An install stopped after it staged a file. The user set its journal aside,
// installed the skill, and a removal then stopped after it moved the copy
// into its staging folder. The user put the install journal back and gave
// the removal journal the install journal's id and paths. Sync plans both
// staging folders at one path, so it stops before it inspects either.
test('doctor stops on a journal whose staging folder overlaps an earlier one', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const install = onlyJournal(join(cwd, '.atlas/skill-transactions'))
  const aside = join(cwd, 'journal-aside.json')
  renameSync(install.path, aside)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterStaging')
  renameSync(aside, install.path)

  const removals = join(cwd, '.atlas/skill-removals')
  const removal = onlyJournal(removals)
  const { staging, backup } = install.journal
  renameSync(removal.path, join(removals, install.name))

  writeFileSync(
    join(removals, install.name),
    JSON.stringify({ ...removal.journal, staging, backup }),
  )

  const message = 'Multiple planned destinations overlap'
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill removal stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('drops this record')
  expect(doctor.stdout).not.toContain(folderDeleteCommand(join(cwd, staging)))
})
