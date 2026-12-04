import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  folderDeleteCommand,
  homesSupport,
  pasteCommand,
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

const markerNotice = (folder: string, dryRun = false) =>
  `The ${marker} file of the skill copy at ${shownPath(folder)} differs from the file Atlas writes for this copy. Atlas ${dryRun ? 'would keep' : 'keeps'} the copy.`

const edited = (folder: string, dryRun = false) =>
  `${markerNotice(folder, dryRun)} Restore the file, or delete the copy and run atlas sync to install it again.`

test('sync keeps the record of a copy whose marker was edited and reports the edit', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  success(cwd, 'init')
  success(cwd, ...add)
  const folder = join(cwd, '.agents/skills/review-check')
  const { identity } = record(cwd)
  expect(identity).toBeString()
  const written = editMarker(folder)

  for (const args of [
    ['sync', '--dry-run'],
    [...add, '--dry-run'],
  ]) {
    const dryRun = successWithWarnings(cwd, ...args)

    expect(dryRun.stderr).toContain(markerNotice(folder, true))
    expectNoOutput(dryRun, 'Atlas keeps the copy.')
    expect(record(cwd).identity).toBe(identity)
  }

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

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stderr).toContain(keptWarning(folder))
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

  expect(removed.stderr).toContain(keptWarning(folder))
})

test.each(['unrecorded', 'replaced'])(
  'skill remove reports an edited marker when the copy is %s',
  (provenance) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, ...add)
    const folder = join(cwd, '.agents/skills/review-check')
    editMarker(folder)
    const file = join(folder, marker)
    const editedBytes = readFileSync(file)

    if (provenance === 'unrecorded') {
      rmSync(join(cwd, '.atlas/skill-installs.json'))
    } else {
      const original = join(cwd, 'original')
      renameSync(folder, original)
      cpSync(original, folder, { recursive: true })
    }

    const removal = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    expect(removal.stderr).toContain(
      `Left its ${marker} file because it differs from the file Atlas writes for this copy.`,
    )

    expect(readFileSync(file)).toEqual(editedBytes)
  },
)

test.each(['retirement', 'skill remove'])(
  '%s keeps a valid marker for another source as unverified',
  (operation) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, ...add)
    const folder = join(cwd, '.agents/skills/review-check')
    const file = join(folder, marker)
    const written = JSON.parse(readFileSync(file, 'utf8'))

    const foreign =
      JSON.stringify({
        ...written,
        source: './other-source',
        sha256: 'a'.repeat(64),
      }) + '\n'

    writeFileSync(file, foreign)

    for (const command of ['sync', 'doctor']) {
      const result = run(cwd, command)
      expect(result.code).toBe(1)

      expect(result.stdout + result.stderr).toContain(
        'belongs to a different skill source',
      )

      expectNoOutput(result, 'differs from the file Atlas writes')
    }

    if (operation === 'retirement') {
      selectProjectHosts(cwd, ['claude'])
      const doctor = success(cwd, 'doctor')

      expect(doctor.stdout).toContain(
        'atlas sync keeps it because its marker names a different skill source.',
      )

      expectNoOutput(doctor, 'differs from the file Atlas writes')
    }

    const result =
      operation === 'retirement'
        ? successWithWarnings(cwd, 'sync')
        : successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    expect(result.stderr).toContain(
      'because its marker names a different skill source.',
    )

    expectNoOutput(result, 'differs from the file Atlas writes')
    expect(readFileSync(file, 'utf8')).toBe(foreign)
  },
)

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

const keptWarning = (folder: string, dryRun = false) =>
  `${markerNotice(folder, dryRun)}${deleteStep(folder)}`

test.each(malformedMarkers)(
  'selected copy with marker case %s',
  (_, corrupt) => {
    const { cwd, source, folder, expectKept } = corruptCopy(corrupt)
    const before = record(cwd)

    for (const args of [['sync', '--dry-run'], ['sync'], add]) {
      const result = successWithWarnings(cwd, ...args)
      expect(result.stdout).toContain('current:')

      expect(result.stderr).toContain(
        edited(folder, args.includes('--dry-run')),
      )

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
    expect(removal.stderr).toContain(keptWarning(folder))
    expectKept()
  },
)

test.each(malformedMarkers)(
  'retiring copy with marker case %s',
  (_, corrupt) => {
    const { cwd, folder, expectKept } = corruptCopy(corrupt)
    selectProjectHosts(cwd, ['claude'])
    const dryRun = successWithWarnings(cwd, 'sync', '--dry-run')
    expect(dryRun.stderr).toContain(keptWarning(folder, true))
    expectKept()

    const doctor = success(cwd, 'doctor')

    expect(doctor.stdout).toContain(keptWarning(folder))

    const install = successWithWarnings(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'claude',
      '--dry-run',
    )

    expect(install.stderr).toContain(keptWarning(folder, true))
    expectKept()

    const sync = successWithWarnings(cwd, 'sync')
    expect(sync.stderr).toContain(keptWarning(folder))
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
    expect(removal.stderr).toContain(keptWarning(folder))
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

  expect(install.stderr).toContain(keptWarning(folder))

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)

  expectKept()
})

test('doctor names the edited marker when another copy blocks retirement', () => {
  const { cwd, folder, expectKept } = corruptCopy(() => Buffer.from('{'))
  selectProjectHosts(cwd, ['claude'])
  mkdirSync(join(cwd, '.claude/skills/review-check'), { recursive: true })

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('An unmanaged skill exists')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain('An unmanaged skill exists')

  expect(doctor.stdout).toContain(
    'atlas sync stops at .claude/skills/review-check/SKILL.md first. After you fix it, atlas sync drops the install record.',
  )

  expect(doctor.stdout).toContain(markerNotice(folder))
  expectNoOutput(doctor, 'Restore the file')
  expectKept()
})

test.each(['retirement', 'skill remove'])(
  'doctor gives a working delete command after %s drops the install record',
  (operation) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, ...add)
    const folder = join(cwd, '.agents/skills/review-check')
    const written = editMarker(folder)
    const editedBytes = readFileSync(join(folder, marker))

    if (operation === 'retirement') selectProjectHosts(cwd, ['claude'])

    const args =
      operation === 'retirement'
        ? ['sync']
        : ['skill', 'remove', 'review-check']

    const preview = successWithWarnings(cwd, ...args, '--dry-run')
    expect(preview.stderr).toContain(keptWarning(folder, true))
    expect(record(cwd).identity).toBeString()

    const result = successWithWarnings(cwd, ...args)
    expect(result.stderr).toContain(keptWarning(folder))
    expectNoOutput(result, 'Restore the file')
    expect(readFileSync(join(folder, marker))).toEqual(editedBytes)

    const doctor = success(cwd, 'doctor')

    expect(doctor.stdout).toContain(
      `Atlas did not delete it because it cannot show that it created it on this machine.${deleteStep(folder)}`,
    )

    expectNoOutput(doctor, 'Restore the file')

    writeFileSync(join(folder, marker), written)
    success(cwd, ...args)
    expect(existsSync(folder)).toBe(true)

    const restored = success(cwd, 'doctor')

    expect(restored.stdout).toContain(
      `Atlas did not delete it because it cannot show that it created it on this machine.${deleteStep(folder)}`,
    )

    const command = restored.stdout.match(
      /To delete it, run:\r?\n  ([^\r\n]+)/,
    )?.[1]

    expect(command).toBe(folderDeleteCommand(folder))

    if (command === undefined)
      throw new Error('Doctor printed no delete command.')

    pasteCommand(command, cwd)
    expect(existsSync(folder)).toBe(false)
  },
)

test('doctor and sync keep an adopted retiring copy with a malformed marker', () => {
  const { cwd, folder, expectKept } = corruptCopy(() => Buffer.from('{'), true)
  selectProjectHosts(cwd, ['claude'])

  const reasonAndAdvice = `because it was adopted.${deleteStep(folder)}`
  const doctor = success(cwd, 'doctor')
  expect(doctor.stdout).toContain(`atlas sync keeps it ${reasonAndAdvice}`)

  for (const args of [['sync', '--dry-run'], ['sync']]) {
    const sync = successWithWarnings(cwd, ...args)

    expect(sync.stderr).toContain(
      `recorded skill copy at ${shownPath(folder)} ${reasonAndAdvice}`,
    )

    expectKept()
  }
})
