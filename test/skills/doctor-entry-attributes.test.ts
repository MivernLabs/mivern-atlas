import { join } from 'node:path'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  deniedError,
  homesSupport,
  skillsSupport,
  withoutAttributes,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, run, instructions } = skillsSupport

// Only macOS has ACL entries that deny reading an entry's attributes, and
// root reads every entry.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

const unreadable = 'Atlas cannot list or search this folder.'

// The most note folders leadingNotes adds. APFS lists a folder by a hash of
// each name, and the home fixture here needs 226 notes on APFS.
const noteLimit = 2000

// Adds folders named !note-<n> to folder until the disk lists one of them
// first, and returns their paths. Doctor must judge no folder by the first
// entry that the disk lists. A disk that lists by name, such as HFS+ or
// NTFS, lists !note-0 before the fixture's folders, whose names start with
// a dot or a letter, because ! sorts before both. The test fails when no
// note comes first within noteLimit.
function leadingNotes(folder: string): string[] {
  for (let n = 0; !readdirSync(folder)[0]?.startsWith('!note-'); n++) {
    if (n === noteLimit)
      throw new Error(`No note came first in ${folder} after ${n} notes.`)

    mkdirSync(join(folder, `!note-${n}`))
  }

  return readdirSync(folder)
    .filter((name) => name.startsWith('!note-'))
    .map((name) => join(folder, name))
}

// A personal profile for Cursor, which reads ~/.agents/skills and
// ~/.claude/skills, with a skill named first in both.
function cursorProfile() {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  mkdirSync(join(home, '.atlas'))

  writeFileSync(
    join(home, '.atlas/atlas.json'),
    JSON.stringify({ schema: 1, hosts: ['cursor'], packs: {} }),
  )

  for (const folder of ['.agents/skills/first', '.claude/skills/first']) {
    mkdirSync(join(home, folder), { recursive: true })

    writeFileSync(
      join(home, folder, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: first'),
    )
  }

  expect(run(cwd, 'sync', ...scope).code).toBe(0)

  return { cwd, home, scope }
}

// No record names a staging folder, so doctor has no paths to compare by
// the disk's case rule and reads no attributes of the home's entries.
test.skipIf(skipAttributes)(
  'doctor passes when it may not read the attributes of an entry in the home',
  () => {
    const { cwd, home, scope } = cursorProfile()

    withoutAttributes(leadingNotes(home), () => {
      const doctor = run(cwd, 'doctor', ...scope)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)
      expect(doctor.stdout).toContain('duplicate copies of skill "first"')
      expect(doctor.code).toBe(0)
    })
  },
)

// Atlas may list and search ~/.claude/skills, so doctor scans it for
// duplicate skills and staging folders, though it may not read the
// attributes of the entries that the disk lists first.
test.skipIf(skipAttributes)(
  'doctor scans a host folder whose first entry hides its attributes',
  () => {
    const { cwd, home, scope } = cursorProfile()
    const claude = join(home, '.claude/skills')

    const stage =
      '.atlas-staging-review-check.0a1b2c3d-0000-4000-8000-000000000001'

    mkdirSync(join(claude, stage))
    writeFileSync(join(claude, stage, 'notes.md'), 'Notes.\n')

    withoutAttributes(leadingNotes(claude), () => {
      const doctor = run(cwd, 'doctor', ...scope)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)
      expect(doctor.stdout).not.toContain(unreadable)
      expect(doctor.stdout).toContain('duplicate copies of skill "first"')
      expect(doctor.stdout).toContain(`.claude/skills/${stage}`)
      expect(doctor.stdout).toContain('left from an interrupted run')
    })
  },
)
