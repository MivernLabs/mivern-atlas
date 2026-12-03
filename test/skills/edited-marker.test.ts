import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, instructions, selectProjectHosts } =
  skillsSupport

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

const malformedMarkers = [
  ['empty', () => Buffer.alloc(0)],
  ['truncated', () => Buffer.from('{"source":')],
  ['null', () => Buffer.from('null')],
  ['array', () => Buffer.from('[]')],
  ['empty object', () => Buffer.from('{}')],
  ['missing source', () => Buffer.from('{"sha256":"digest"}')],
  ['missing sha256', () => Buffer.from('{"source":"./review-check"}')],
  ['empty source', () => Buffer.from('{"source":"","sha256":"digest"}')],
  [
    'empty sha256',
    () => Buffer.from('{"source":"./review-check","sha256":""}'),
  ],
  ['wrong source type', () => Buffer.from('{"source":42,"sha256":"digest"}')],
  [
    'wrong sha256 type',
    () => Buffer.from('{"source":"./review-check","sha256":[]}'),
  ],
  [
    'wrong revision type',
    () =>
      Buffer.from(
        '{"source":"./review-check","sha256":"digest","revision":null}',
      ),
  ],
  [
    'invalid UTF-8 in the source',
    (written: Buffer) => {
      const field = '"source":"'
      const offset = written.indexOf(field)
      expect(offset).toBeGreaterThanOrEqual(0)

      written[offset + field.length] = 0xff

      return written
    },
  ],
] satisfies [string, (written: Buffer) => Buffer][]

function corruptCopy(corrupt: (written: Buffer) => Buffer, adopted = false) {
  const cwd = fixture()
  const source = localSkill(cwd)
  success(cwd, 'init')
  const folder = join(cwd, '.agents/skills/review-check')

  if (adopted) cpSync(source, folder, { recursive: true })

  success(cwd, ...add)
  const file = join(folder, marker)
  const bytes = corrupt(readFileSync(file))
  writeFileSync(file, bytes)

  const expectKept = () => {
    expect(readFileSync(file).equals(bytes)).toBe(true)
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  }

  return { cwd, source, folder, expectKept }
}

const deleteStep = (folder: string) =>
  `\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`

const removalWarning = (folder: string) =>
  `Kept skill copy at ${shownPath(folder)} because Atlas could not verify its ownership. Left its ${marker} file because it differs from the file Atlas writes.${deleteStep(folder)}`

const retirementWarning = (folder: string) =>
  `Left obsolete skill copy at ${shownPath(folder)} because it has local edits or its ownership could not be verified.${deleteStep(folder)}`

test.each(malformedMarkers)(
  'selected copy with marker case %s',
  (_, corrupt) => {
    const { cwd, source, folder, expectKept } = corruptCopy(corrupt)
    const before = record(cwd)

    for (const args of [['sync', '--dry-run'], ['sync'], add]) {
      const result = successWithWarnings(cwd, ...args)
      expect(result.stdout).toContain('current:')
      expect(result.stderr).toContain(edited(folder))
      expect(record(cwd)).toEqual(before)
      expectKept()
    }

    const doctor = success(cwd, 'doctor')

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        `.agents/skills/review-check/${marker}`,
        edited(folder),
      ),
    )

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nVersion two.\n')
    const update = run(cwd, ...add)
    expect(update.code).toBe(1)
    expect(update.stderr).toContain(edited(folder))
    expect(record(cwd)).toEqual(before)
    expectKept()

    const removal = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
    expect(removal.stderr).toContain(removalWarning(folder))
    expectKept()
  },
)

test.each(malformedMarkers)(
  'retiring copy with marker case %s',
  (_, corrupt) => {
    const { cwd, folder, expectKept } = corruptCopy(corrupt)
    selectProjectHosts(cwd, ['claude'])
    const dryRun = successWithWarnings(cwd, 'sync', '--dry-run')
    expect(dryRun.stderr).toContain(retirementWarning(folder))
    expectKept()

    const doctor = success(cwd, 'doctor')

    expect(doctor.stdout).toContain(
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it, but atlas sync keeps it because its ownership could not be verified.${deleteStep(folder)}`,
    )

    const install = successWithWarnings(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'claude',
      '--dry-run',
    )

    expect(install.stderr).toContain(retirementWarning(folder))
    expectKept()

    const sync = successWithWarnings(cwd, 'sync')
    expect(sync.stderr).toContain(retirementWarning(folder))
    expectKept()

    expect(
      readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
    ).toBe(instructions)
  },
)

test.each(malformedMarkers)(
  'skill remove keeps the retiring copy for marker case %s',
  (_, corrupt) => {
    const { cwd, folder, expectKept } = corruptCopy(corrupt)
    selectProjectHosts(cwd, ['claude'])
    const removal = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
    expect(removal.stderr).toContain(removalWarning(folder))
    expectKept()
  },
)

test('skill add keeps a retiring copy with a truncated marker', () => {
  const { cwd, folder, expectKept } = corruptCopy(() => Buffer.from('{'))
  selectProjectHosts(cwd, ['claude'])

  const install = successWithWarnings(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'claude',
  )

  expect(install.stderr).toContain(retirementWarning(folder))

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)

  expectKept()
})

test('doctor and sync keep an adopted retiring copy with a malformed marker', () => {
  const { cwd, folder, expectKept } = corruptCopy(() => Buffer.from('{'), true)
  selectProjectHosts(cwd, ['claude'])

  const doctor = success(cwd, 'doctor')

  expect(doctor.stdout).toContain(
    `Atlas did not delete it because it cannot show that it created it on this machine.${deleteStep(folder)}`,
  )

  const sync = successWithWarnings(cwd, 'sync')

  expect(sync.stderr).toContain(
    `Left recorded skill copy at ${shownPath(folder)} because it was adopted.${deleteStep(folder)}`,
  )

  expectKept()
})
