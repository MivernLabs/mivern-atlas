import { join } from 'node:path'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, instructions } = skillsSupport

const { expectNoOutput, success, successWithWarnings } = skillsSupport

const add = ['skill', 'add', './review-check', '--host', 'codex']
const marker = '.atlas-skill.json'

function record(cwd: string) {
  return JSON.parse(
    readFileSync(join(cwd, '.atlas/skill-installs.json'), 'utf8'),
  ).skills['review-check'][0]
}

// The marker still names the same pin, in a form Atlas does not write.
function editMarker(folder: string) {
  const file = join(folder, marker)
  const written = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify(JSON.parse(written), null, 2) + '\n')

  return written
}

const edited = (folder: string) =>
  `The ${marker} file of the skill copy at ${shownPath(folder)} differs from the file Atlas writes, so Atlas does not update or remove the copy. Restore the file, or delete the copy and run atlas sync to install it again.`

test('sync keeps the record of a copy whose marker was edited and reports the edit', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  success(cwd, 'init')
  success(cwd, ...add)
  const folder = join(cwd, '.agents/skills/review-check')
  const { identity } = record(cwd)
  expect(identity).toBeString()
  const written = editMarker(folder)

  const sync = successWithWarnings(cwd, 'sync')
  expect(sync.stdout).toContain('current:')
  expect(sync.stderr).toContain(edited(folder))
  expect(record(cwd).identity).toBe(identity)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/review-check/${marker}`,
      `${edited(folder)}`,
    ),
  )

  // An update refuses the copy with the same advice.
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nVersion two.\n')
  const update = run(cwd, ...add)
  expect(update.code).toBe(1)
  expect(update.stderr).toContain(edited(folder))

  // A restored marker lets the update and the removal use the record.
  writeFileSync(join(folder, marker), written)
  expect(success(cwd, ...add).stdout).toContain('update:')

  expect(success(cwd, 'skill', 'remove', 'review-check').stdout).toContain(
    `Removed skill copy at ${shownPath(folder)}.`,
  )

  expect(existsSync(folder)).toBe(false)
})

// A marker that names another digest makes the copy look locally edited.
// Doctor still names the edited marker, which is the cause.
test('doctor names an edited marker beside the local edits it causes', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, ...add)
  const folder = join(cwd, '.agents/skills/review-check')
  const file = join(folder, marker)
  const written = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...written, sha256: 'a'.repeat(64) }))

  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).toContain('has local edits')
  expect(doctor.stdout).toContain(edited(folder))
})

test('skill remove keeps a created copy whose marker was edited and names the record', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, ...add)
  const folder = join(cwd, '.agents/skills/review-check')
  editMarker(folder)
  successWithWarnings(cwd, 'sync')
  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  expectNoOutput(removed, 'this machine has no record')

  expect(removed.stderr).toContain(
    `Kept skill copy at ${shownPath(folder)} because Atlas could not verify its ownership. Left its ${marker} file because it differs from the file Atlas writes.`,
  )
})

test('a copy deleted after its marker was edited installs again on sync', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, ...add)
  const folder = join(cwd, '.agents/skills/review-check')
  editMarker(folder)
  successWithWarnings(cwd, 'sync')
  rmSync(folder, { recursive: true })
  expect(success(cwd, 'sync').stdout).toContain('install:')

  expectNoOutput(success(cwd, 'sync'), 'differs from the file Atlas writes')
})
