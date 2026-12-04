import { join } from 'node:path'
import {
  chmodSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, interrupt, instructions } = skillsSupport

// Root reads every file, and Windows ignores mode bits.
const skipPermissions = process.getuid?.() === 0 || process.platform === 'win32'

// A project Codex update of review-check that stopped right after it moved
// the copy into its staging folder's previous folder. The staging folder's
// previous folder then holds the only copy.
function interruptedUpdate() {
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

  const journals = join(cwd, '.atlas/skill-transactions')
  const [record] = readdirSync(journals)
  expect(record).toBeDefined()
  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()

  return {
    cwd,
    journal: join(journals, record!),
    base,
    stage: stage!,
  }
}

// The user deleted the identity from the journal and kept its publication.
// Sync inspects the journal before it would drop it, and that inspection
// stops sync. So doctor fails on the journal's line with sync's message,
// says nothing about dropping it and prints no command that deletes the
// staging folder, whose previous folder holds the only copy.
test('doctor stops on a journal without an identity whose inspection stops sync', () => {
  const { cwd, journal, base, stage } = interruptedUpdate()
  const record = JSON.parse(readFileSync(journal, 'utf8'))
  expect(record.publication).toBeDefined()
  delete record.identity
  writeFileSync(journal, JSON.stringify(record))
  const message = 'Unexpected or modified content in skill transaction'

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  expect(sync.stderr).toContain(
    `Check this entry: ${shownPath(join(base, stage))}.`,
  )

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).toContain('cannot recover yet.')
  expect(doctor.stdout).not.toContain('drops this record')
  expect(doctor.stdout).not.toContain('is missing from its recorded install')
  expect(doctor.stdout).not.toContain('rm -r')
  expect(doctor.stdout).not.toContain('Remove-Item')
})

// The user denied read access to the journal and spelled the staging
// folder's record id in upper case. Doctor still finds the record from the
// folder's name and prints no command that deletes the folder, whose
// previous folder holds the only copy.
test.skipIf(skipPermissions)(
  'doctor matches a staging folder to an unreadable record whatever the case of its id',
  () => {
    const { cwd, journal, base, stage } = interruptedUpdate()
    const id = stage.slice(stage.lastIndexOf('.') + 1)
    const renamed = stage.slice(0, -id.length) + id.toUpperCase()
    renameSync(join(base, stage), join(base, renamed))
    chmodSync(journal, 0)

    try {
      expect(run(cwd, 'sync').code).toBe(1)

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(1)
      expect(doctor.stdout).toContain(renamed)
      expect(doctor.stdout).toContain('Atlas cannot verify that record.')
      expect(doctor.stdout).not.toContain('rm -r')
    } finally {
      chmodSync(journal, 0o644)
    }
  },
)
