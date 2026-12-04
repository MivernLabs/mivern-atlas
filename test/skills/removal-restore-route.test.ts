import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  keptRemovalSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { run, instructions } = skillsSupport
const { why, projectCopy, expectStops, expectRestored } = keptRemovalSupport

// With the recorded route intact, recovery puts the copy back and nothing
// stops.
test('doctor passes when a removal puts back a copy on an intact route', () => {
  const { cwd, copy } = projectCopy()
  expect(existsSync(copy)).toBe(false)

  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).not.toContain('is missing from')

  expect(doctor.stdout).toContain('Run atlas sync to recover it.')
  expect(doctor.code).toBe(0)

  expectRestored(cwd, [], copy)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
})

test('doctor reports a blocked recovery without marking the staged copy missing', () => {
  const { cwd, copy } = projectCopy()
  const installs = join(cwd, '.atlas/skill-transactions')
  const badRecord = join(installs, '00000000-0000-0000-0000-000000000001.json')
  mkdirSync(installs, { recursive: true })
  writeFileSync(badRecord, '{}')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

  expect(doctor.stdout).toContain(
    'atlas sync stops at .atlas/skill-transactions/00000000-0000-0000-0000-000000000001.json first. After you fix it, atlas sync recovers it.',
  )

  expect(doctor.stdout).not.toContain('is missing from')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Cannot verify skill transaction record')
  expect(existsSync(copy)).toBe(false)

  renameSync(badRecord, join(cwd, 'record-aside.json'))
  expectRestored(cwd, [], copy)
})

test.each(['empty', 'nonempty'])(
  'an occupied path stops recovery before sync writes when the folder is %s',
  (contents) => {
    const { cwd, copy } = projectCopy()
    const guidance = join(cwd, 'AGENTS.md')
    const records = join(cwd, '.atlas/skill-removals')
    const [record] = readdirSync(records)
    const journal = join(records, record!)
    const recorded = readFileSync(journal)
    const sourceFile = join(cwd, 'review-check/SKILL.md')
    const staged = readFileSync(sourceFile)
    const notes = join(copy, 'notes.txt')
    rmSync(guidance)
    mkdirSync(copy)

    if (contents === 'nonempty') writeFileSync(notes, 'Keep this file.\n')

    expectStops(
      cwd,
      [],
      `Skill destination "${shownPath(copy)}" of an interrupted removal already exists. Move it aside so recovery can put the staged copy back. Then run atlas sync.`,
    )

    expect(existsSync(guidance)).toBe(false)
    expect(readFileSync(journal)).toEqual(recorded)
    expect(readFileSync(sourceFile)).toEqual(staged)

    const aside = join(cwd, 'copy-aside')
    renameSync(copy, aside)
    expectRestored(cwd, [], copy)
    expect(existsSync(guidance)).toBe(true)
    expect(readdirSync(records)).toEqual([])

    if (contents === 'nonempty')
      expect(readFileSync(join(aside, 'notes.txt'), 'utf8')).toBe(
        'Keep this file.\n',
      )
  },
)

test('a removal that puts back a copy behind a new host folder link stops doctor and sync before they write', () => {
  const { cwd, agents, copy } = projectCopy()
  const moved = join(cwd, '.agents-real')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')
  const guidance = join(cwd, 'AGENTS.md')
  rmSync(guidance)

  expectStops(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted removal leads through the link ${shownPath(agents)}. ${why} Replace the link with the original folder. Then run atlas sync.`,
  )

  expect(existsSync(guidance)).toBe(false)
  rmSync(agents)
  renameSync(moved, agents)
  expectRestored(cwd, [], copy)
  expect(existsSync(guidance)).toBe(true)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
})

test('a removal that puts back a copy whose path is now a link says to move the link aside', () => {
  const { cwd, copy } = projectCopy()
  const elsewhere = join(cwd, 'elsewhere')
  mkdirSync(elsewhere)
  symlinkSync(elsewhere, copy, 'dir')

  expectStops(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted removal is now a link. ${why} Move the link aside. Then run atlas sync.`,
  )

  rmSync(copy)
  expectRestored(cwd, [], copy)
})

test('skill remove and skill add stop before they change skill state when the copy they put back sits behind a new link', () => {
  const { cwd, agents, copy } = projectCopy()
  const moved = join(cwd, '.agents-real')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')
  const manifest = join(cwd, 'atlas.skills.json')
  const selections = readFileSync(manifest)
  const removals = readdirSync(join(cwd, '.atlas/skill-removals'))

  // Recovery plans every record, whatever skill the command loads.
  const other = join(cwd, 'other-check')
  mkdirSync(other)

  writeFileSync(
    join(other, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: other-check'),
  )

  const stop = `Skill destination "${shownPath(copy)}" of an interrupted removal leads through the link ${shownPath(agents)}.`

  for (const command of [
    ['skill', 'remove', 'review-check'],
    ['skill', 'add', './other-check', '--host', 'claude'],
  ]) {
    const result = run(cwd, ...command)
    expect(result.stderr).toContain(stop)
    expect(result.code).toBe(1)
    expect(readFileSync(manifest)).toEqual(selections)
    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual(removals)
  }

  expect(existsSync(join(cwd, '.claude/skills/other-check'))).toBe(false)
})
