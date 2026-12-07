import { join } from 'node:path'
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { fileIdentity } from '../../src/files/index.ts'
import { snapshot } from '../../src/skills/transactions/index.ts'
import { checkInPlace } from '../../src/skills/install/index.ts'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const add = ['skill', 'add', './review-check', '--host', 'codex']
const options = '{ scope: "project", hosts: ["codex"] }'
const updated = instructions + '\nVersion two.\n'

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

function leftovers(cwd: string) {
  return [
    ...readdirSync(join(cwd, '.agents/skills')).filter((name) =>
      name.startsWith('.atlas'),
    ),
    ...readdirSync(join(cwd, '.atlas/skill-transactions')),
  ]
}

// Every entry below folder with each file's content, so a test can show
// that nothing changed.
function contents(folder: string) {
  return Object.fromEntries(
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .sort()
      .map((path) => {
        const file = join(folder, path)

        return [
          path,
          lstatSync(file).isDirectory() ? '/' : readFileSync(file, 'utf8'),
        ]
      }),
  )
}

// A skill with the given files beside SKILL.md, adopted from an identical
// folder the user made in .agents/skills.
function adopted(cwd: string, files: Record<string, string>) {
  const source = localSkill(cwd)

  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(source, path, '..'), { recursive: true })
    writeFileSync(join(source, path), text)
  }

  const folder = join(cwd, '.agents/skills/review-check')
  mkdirSync(join(cwd, '.agents/skills'), { recursive: true })
  Bun.spawnSync(['cp', '-R', source, folder], { env: childEnvironment({}) })
  success(cwd, 'init')
  expect(success(cwd, ...add)).toContain('adopt:')

  return { source, folder }
}

// Whether the disk that holds folder treats names that differ only in case
// as one entry.
function caseInsensitive(folder: string) {
  const probe = join(folder, 'case-probe')
  writeFileSync(probe, '')
  const folded = existsSync(join(folder, 'CASE-PROBE'))
  rmSync(probe)

  return folded
}

test.each([
  ['a folder into a file', 'ref/a.md', 'ref', 'turns ref into a file.'],
  ['a file into a folder', 'ref', 'ref/a.md', 'turns ref into a folder.'],
])(
  'an adopted update that turns %s is refused with its own message',
  (_, before, after, message) => {
    const cwd = fixture()
    const { source, folder } = adopted(cwd, { [before]: 'Old.\n' })
    const kept = contents(folder)
    rmSync(join(source, 'ref'), { recursive: true })
    mkdirSync(join(source, after, '..'), { recursive: true })
    writeFileSync(join(source, after), 'New.\n')
    writeFileSync(join(source, 'SKILL.md'), updated)
    const result = run(cwd, ...add)
    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `The new version of the skill at ${shownPath(folder)} ${message} Move the adopted copy aside, then rerun the command.`,
    )

    expect(contents(folder)).toEqual(kept)
    expect(leftovers(cwd)).toEqual([])
  },
)

test('an adopted update reports a hard-linked file in the copy and changes nothing', () => {
  const cwd = fixture()
  const { source, folder } = adopted(cwd, { 'extra.md': 'Extra.\n' })
  linkSync(join(folder, 'extra.md'), join(cwd, 'hard-link'))
  writeFileSync(join(source, 'SKILL.md'), updated)
  const result = run(cwd, ...add)
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `${shownPath(join(folder, 'extra.md'))} is a link, a hard-linked file or another entry that Atlas does not publish or remove in a skill copy.`,
  )

  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(leftovers(cwd)).toEqual([])
})

test('checkInPlace accepts a new version that keeps each entry kind', () => {
  const cwd = fixture()
  const folder = join(cwd, 'copy')
  mkdirSync(join(folder, 'ref'), { recursive: true })
  writeFileSync(join(folder, 'ref/a.md'), 'A.\n')
  const next = join(cwd, 'next')
  mkdirSync(join(next, 'ref'), { recursive: true })
  writeFileSync(join(next, 'ref/a.md'), 'Changed.\n')
  writeFileSync(join(next, 'added.md'), 'Added.\n')

  expect(() =>
    checkInPlace(folder, snapshot(folder), snapshot(next)),
  ).not.toThrow()
})

test('checkInPlace refuses a rename to a name the disk folds into the old one', () => {
  const cwd = fixture()
  const folder = join(cwd, 'copy')
  mkdirSync(folder)

  if (!caseInsensitive(folder)) return

  writeFileSync(join(folder, 'zeta.md'), 'Z.\n')
  const next = join(cwd, 'next')
  mkdirSync(next)
  writeFileSync(join(next, 'Zeta.md'), 'Z.\n')

  expect(() => checkInPlace(folder, snapshot(folder), snapshot(next))).toThrow(
    'renames zeta.md to Zeta.md, and this disk treats both names as the same entry. Atlas changed nothing.',
  )
})

// On a case-insensitive disk the new Zeta.md would land on the old zeta.md,
// so the update stops before it moves the changed SKILL.md.
test('an adopted update with a case-only rename changes nothing on a case-insensitive disk', () => {
  const cwd = fixture()
  const { source, folder } = adopted(cwd, { 'zeta.md': 'Zeta.\n' })
  renameSync(join(source, 'zeta.md'), join(source, 'Zeta.md'))
  writeFileSync(join(source, 'SKILL.md'), updated)
  const result = run(cwd, ...add)

  if (!caseInsensitive(cwd)) {
    expect(result.code).toBe(0)

    expect(readdirSync(folder).sort()).toEqual([
      '.atlas-skill.json',
      'SKILL.md',
      'Zeta.md',
    ])

    return
  }

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    'renames zeta.md to Zeta.md, and this disk treats both names as the same entry.',
  )

  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)

  expect(readdirSync(folder).sort()).toEqual([
    '.atlas-skill.json',
    'SKILL.md',
    'zeta.md',
  ])

  expect(leftovers(cwd)).toEqual([])
  expect(success(cwd, 'sync')).toContain('current:')
})

// A personal copy resolves through the disk's spelling, which is not a link.
test('a personal copy Atlas created takes a case-only rename', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  writeFileSync(join(source, 'zeta.md'), 'Zeta.\n')
  success(cwd, 'init', ...scope)
  success(cwd, ...add, ...scope)
  renameSync(join(source, 'zeta.md'), join(source, 'Zeta.md'))
  writeFileSync(join(source, 'SKILL.md'), updated)
  expect(success(cwd, ...add, ...scope)).toContain('update:')
  const folder = join(home, '.agents/skills/review-check')

  expect(readdirSync(folder).sort()).toEqual([
    '.atlas-skill.json',
    'SKILL.md',
    'Zeta.md',
  ])

  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(updated)
})

test('a created copy takes a new version that turns a file into a folder', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  writeFileSync(join(source, 'ref'), 'Old.\n')
  success(cwd, 'init')
  success(cwd, ...add)
  rmSync(join(source, 'ref'))
  mkdirSync(join(source, 'ref'))
  writeFileSync(join(source, 'ref/a.md'), 'New.\n')
  expect(success(cwd, ...add)).toContain('update:')

  expect(
    readFileSync(join(cwd, '.agents/skills/review-check/ref/a.md'), 'utf8'),
  ).toBe('New.\n')
})

// The update moved SKILL.md before the kill. The user then deleted extra.md,
// which still held the old version. Recovery does not put it back.
test('recovery stops when a file of an interrupted in-place update was deleted', () => {
  const cwd = fixture()
  const { source, folder } = adopted(cwd, { 'extra.md': 'Extra.\n' })
  const identity = fileIdentity(folder)
  writeFileSync(join(source, 'SKILL.md'), updated)
  writeFileSync(join(source, 'extra.md'), 'Extra two.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, { afterMove: () => process.exit(75) })`,
  )

  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(updated)
  rmSync(join(folder, 'extra.md'))

  for (const args of [['sync', '--dry-run'], ['sync'], add]) {
    const result = run(cwd, ...args)
    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `${shownPath(join(folder, 'extra.md'))} was deleted after an interrupted in-place update of the skill copy at ${shownPath(folder)}. Atlas does not put it back. Move the copy aside to keep it as it is, then rerun the command.`,
    )

    expect(existsSync(join(folder, 'extra.md'))).toBe(false)
  }

  // With the copy moved aside, recovery discards only the staged files.
  const aside = join(cwd, 'aside')
  renameSync(folder, aside)
  const kept = contents(aside)
  expect(success(cwd, 'sync')).toContain('install:')
  expect(contents(aside)).toEqual(kept)
  expect(fileIdentity(aside)).toBe(identity)
  expect(leftovers(cwd)).toEqual([])
  expect(readFileSync(join(folder, 'extra.md'), 'utf8')).toBe('Extra.\n')
})

// The update stops before its first move, and the kill lands while cleanup
// deletes the staged files.
test('sync resumes the cleanup of an adopted update that stopped before its first move', () => {
  const cwd = fixture()
  const { source, folder } = adopted(cwd, { 'extra.md': 'Extra.\n' })
  writeFileSync(join(source, 'SKILL.md'), updated)

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, () => { throw new Error("stop") }, { afterRemove: () => process.exit(75) })`,
  )

  expect(leftovers(cwd)).toHaveLength(2)
  expect(success(cwd, 'sync')).toContain('Cleaned recorded skill staging')
  expect(leftovers(cwd)).toEqual([])
  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('sync resumes the cleanup of an adopted update that moved every file', () => {
  const cwd = fixture()
  const { source, folder } = adopted(cwd, { 'extra.md': 'Extra.\n' })
  writeFileSync(join(source, 'SKILL.md'), updated)

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, { afterRemove: () => process.exit(75) })`,
  )

  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(updated)
  const sync = success(cwd, 'sync')
  expect(sync).toContain('Recovered recorded skill publication')
  expect(leftovers(cwd)).toEqual([])
  // skill add never saved the new pin, so sync returns to the locked version.
  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(run(cwd, 'doctor').code).toBe(0)
})

// An update that drops old.md and adds new.md and zz.md, stopped after it
// moved SKILL.md. new.md and zz.md are still staged, so the update had not
// started to delete the old files.
function stoppedAfterFirstMove(cwd: string, moves = 1) {
  const { source, folder } = adopted(cwd, {
    'extra.md': 'Extra.\n',
    'old.md': 'Old.\n',
  })

  writeFileSync(join(source, 'SKILL.md'), updated)
  rmSync(join(source, 'old.md'))
  writeFileSync(join(source, 'new.md'), 'New.\n')
  writeFileSync(join(source, 'zz.md'), 'Last.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, { afterMove: (() => { let n = 0; return () => { if (++n === ${moves}) process.exit(75) } })() })`,
  )

  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(updated)
  expect(readFileSync(join(folder, 'old.md'), 'utf8')).toBe('Old.\n')
  expect(existsSync(join(folder, 'zz.md'))).toBe(moves === 4)

  return folder
}

// Sync would finish the update, then return the copy to the locked version,
// which brings old.md back.
// After four moves every new file is in place, and the update stopped right
// before it deleted old.md. The journal says whether the deletions started.
test.each([1, 4])(
  'recovery stops when a file the update drops was deleted before the update deleted any, after %p moves',
  (moves) => {
    const cwd = fixture()
    const folder = stoppedAfterFirstMove(cwd, moves)
    rmSync(join(folder, 'old.md'))

    for (const args of [['sync', '--dry-run'], ['sync'], add]) {
      const result = run(cwd, ...args)
      expect(result.code).toBe(1)

      expect(result.stderr).toContain(
        `${shownPath(join(folder, 'old.md'))} was deleted after an interrupted in-place update of the skill copy at ${shownPath(folder)}. Atlas does not put it back. Move the copy aside to keep it as it is, then rerun the command.`,
      )

      expect(existsSync(join(folder, 'old.md'))).toBe(false)
    }
  },
)

test.each([
  [
    'an edited file',
    'extra.md',
    'changed after an interrupted in-place update',
  ],
  [
    'an added file',
    'notes.md',
    'was added after an interrupted in-place update',
  ],
])(
  'recovery names %s in a copy after an interrupted in-place update',
  (_, file, message) => {
    const cwd = fixture()
    const folder = stoppedAfterFirstMove(cwd)
    writeFileSync(join(folder, file), 'Mine.\n')

    for (const args of [['sync', '--dry-run'], ['sync'], add]) {
      const result = run(cwd, ...args)
      expect(result.code).toBe(1)

      expect(result.stderr).toContain(
        `${shownPath(join(folder, file))} ${message} of the skill copy at ${shownPath(folder)}.`,
      )

      expect(result.stderr).toContain(
        'Move the copy aside to keep it as it is, then rerun the command.',
      )

      expect(readFileSync(join(folder, file), 'utf8')).toBe('Mine.\n')
    }

    // With the copy moved aside, recovery discards only the staged files.
    const aside = join(cwd, 'aside')
    renameSync(folder, aside)
    const kept = contents(aside)
    expect(success(cwd, 'sync')).toContain('install:')
    expect(contents(aside)).toEqual(kept)
    expect(leftovers(cwd)).toEqual([])
  },
)

// An update that drops a.md and b.md deletes b.md first, the reverse of the
// recorded tree. The kill lands right after it deleted b.md. Its journal
// names b.md as the entry it deleted last, so a.md must still be there.
function stoppedAfterFirstDeletion(cwd: string) {
  const { source, folder } = adopted(cwd, { 'a.md': 'A.\n', 'b.md': 'B.\n' })
  writeFileSync(join(source, 'SKILL.md'), updated)
  rmSync(join(source, 'a.md'))
  rmSync(join(source, 'b.md'))

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, { afterMove: (() => { let n = 0; return () => { if (++n === 2) process.exit(75) } })() })`,
  )

  expect(existsSync(join(folder, 'b.md'))).toBe(false)
  expect(readFileSync(join(folder, 'a.md'), 'utf8')).toBe('A.\n')

  return folder
}

test('recovery stops when the user deleted a dropped file the update had not deleted yet', () => {
  const cwd = fixture()
  const folder = stoppedAfterFirstDeletion(cwd)
  rmSync(join(folder, 'a.md'))

  for (const args of [['sync', '--dry-run'], ['sync'], add]) {
    const result = run(cwd, ...args)
    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `${shownPath(join(folder, 'a.md'))} was deleted after an interrupted in-place update of the skill copy at ${shownPath(folder)}. Atlas does not put it back. Move the copy aside to keep it as it is, then rerun the command.`,
    )

    expect(existsSync(join(folder, 'a.md'))).toBe(false)
  }
})

test('recovery finishes the deletions of an in-place update that stopped between them', () => {
  const cwd = fixture()
  const folder = stoppedAfterFirstDeletion(cwd)

  expect(success(cwd, 'sync')).toContain(
    `Finished interrupted in-place update of skill copy at ${shownPath(folder)}.`,
  )

  expect(leftovers(cwd)).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
})
