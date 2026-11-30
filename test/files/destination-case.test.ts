import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from 'bun:test'
import { DestinationPlan, UnsafeDestination } from '../../src/files/index.ts'
import { overlapCheck } from '../../src/files/path-overlap.ts'
import { homesSupport, lockSupport, skillsSupport } from '../support/index.ts'

const marker = '.atlas-skill.json'

const { workspace, removeFixtures } = lockSupport
const { fixture, localSkill, run } = skillsSupport

// Each layout plans copies/review-check/SKILL.md while Copies/review-check is
// protected. The two spellings name one folder only where the disk folds case.
const layouts = {
  // Copies/review-check exists, so Atlas compares both spellings directly.
  'the protected folder exists': ['Copies/review-check'],
  // Neither spelling exists, so Atlas probes another entry of the folder.
  'only another entry exists': ['Other'],
  // A disk can keep ı and I, or ß and SS, apart while it folds ASCII, so the
  // probe swaps only the ASCII letters of such an entry.
  'only an entry with ı exists': ['Yazılım'],
  'only an entry with ß exists': ['Straße'],
  // An empty folder shows nothing, so Atlas folds case.
  'the folder is empty': [],
}

function refusal(root: string, folder = 'copies', recorded = 'Copies') {
  const plan = new DestinationPlan(root)
  const planned = join(root, folder, 'review-check/SKILL.md')
  plan.add(planned, planned)

  return () =>
    plan.refuse({
      paths: [join(root, recorded, 'review-check')],
      marker,
      home: [],
    })
}

// Neither name exists, so only the folder's other entry tells how it reads
// names.
function unicodeRefusal(folder: string, recorded: string) {
  const root = workspace()
  layout(root, ['Other'])

  return refusal(root, folder, recorded)
}

function layout(root: string, folders: string[]) {
  for (const folder of folders)
    mkdirSync(join(root, folder), { recursive: true })
}

function caseInsensitiveDisk() {
  const folder = workspace()
  writeFileSync(join(folder, 'probe'), '')
  const folds = existsSync(join(folder, 'PROBE'))
  rmSync(folder, { recursive: true })

  return folds
}

test.skipIf(!caseInsensitiveDisk())(
  'paths that differ only in case overlap on a disk that folds case',
  () => {
    try {
      for (const folders of Object.values(layouts)) {
        const root = workspace()
        layout(root, folders)
        expect(refusal(root)).toThrow(UnsafeDestination)
      }

      // Case-insensitive APFS and exFAT read ẞ as ß.
      expect(unicodeRefusal('Stra\u1e9ee', 'Stra\u00dfe')).toThrow(
        UnsafeDestination,
      )
    } finally {
      removeFixtures()
    }
  },
)

// A disk that keeps case, such as ext4 on Linux, holds Copies and copies as
// two folders. An empty folder shows nothing, so Atlas folds case there.
test.skipIf(caseInsensitiveDisk())(
  'paths that differ only in case do not overlap on a disk that keeps case',
  () => {
    try {
      for (const folders of Object.values(layouts)) {
        const root = workspace()
        layout(root, folders)

        if (folders.length === 0) expect(refusal(root)).toThrow()
        else expect(refusal(root)).not.toThrow()
      }
    } finally {
      removeFixtures()
    }
  },
)

// An ext4 folder with the casefold attribute folds case on Linux. The test
// runs where the file system lets chattr set it on an empty folder.
function casefoldFolder(): string | undefined {
  if (process.platform !== 'linux') return undefined

  const folder = join(workspace(), 'casefold')
  mkdirSync(folder)

  try {
    execFileSync('chattr', ['+F', folder], { stdio: 'pipe' })

    return folder
  } catch {
    removeFixtures()

    return undefined
  }
}

const casefold = casefoldFolder()

test.skipIf(casefold === undefined)(
  'paths that differ only in case overlap in a Linux casefold folder',
  () => {
    try {
      for (const [name, folders] of Object.entries(layouts)) {
        const root = join(casefold!, name)
        mkdirSync(root)
        layout(root, folders)
        expect(refusal(root)).toThrow(UnsafeDestination)
      }
    } finally {
      removeFixtures()
    }
  },
)

// Every system asks the disk when two names differ only in case, and only
// then.
test('the overlap check asks the disk for names that differ only in case', () => {
  const root = resolve('/atlas-root')
  const asked: string[][] = []

  const check = (answer: boolean) =>
    overlapCheck((folder, first, second) => {
      asked.push([folder, first, second])

      return answer
    })

  const recorded = join(root, 'Copies/review-check')
  const planned = join(root, 'copies/review-check/SKILL.md')

  expect(check(true)(recorded, planned)).toBe(true)
  expect(asked).toEqual([[root, 'Copies', 'copies']])
  expect(check(false)(recorded, planned)).toBe(false)

  asked.length = 0
  expect(check(true)(recorded, join(recorded, 'SKILL.md'))).toBe(true)
  expect(check(true)(recorded, join(root, 'other/review-check'))).toBe(false)
  expect(asked).toEqual([])
})

// APFS reads a name in NFC and in NFD as one entry, while NTFS and ext4 keep
// them apart. Atlas asks the disk when the folder exists.
test('names in NFC and NFD overlap only where the disk reads them as one', () => {
  const root = workspace()

  try {
    mkdirSync(join(root, 'caf\u00e9/review-check'), { recursive: true })
    const oneEntry = existsSync(join(root, 'cafe\u0301'))
    const check = refusal(root, 'cafe\u0301', 'caf\u00e9')

    if (oneEntry) expect(check).toThrow(UnsafeDestination)
    else expect(check).not.toThrow()
  } finally {
    removeFixtures()
  }
})

// A case-sensitive APFS volume holds Copies and copies as two folders.
test.skipIf(process.platform !== 'darwin')(
  'paths that differ only in case do not overlap on a case-sensitive APFS volume',
  () => {
    const base = fixture()
    const image = join(base, 'case.dmg')
    const volume = join(base, 'volume')
    mkdirSync(volume)

    const hdiutil = (...args: string[]) =>
      execFileSync('hdiutil', args, { stdio: 'pipe' })

    let attached = false

    try {
      hdiutil(
        'create',
        '-size',
        '16m',
        '-fs',
        'Case-sensitive APFS',
        '-volname',
        'AtlasCase',
        '-type',
        'UDIF',
        image,
      )

      hdiutil('attach', '-nobrowse', '-mountpoint', volume, image)
      attached = true

      for (const [name, folders] of Object.entries(layouts)) {
        const root = join(volume, name)
        mkdirSync(root)
        layout(root, folders)

        if (folders.length === 0) expect(refusal(root)).toThrow()
        else expect(refusal(root)).not.toThrow()
      }

      // APFS reads a name in NFC and in NFD as one, even where it keeps case.
      const forms = join(volume, 'forms')
      mkdirSync(join(forms, 'Other'), { recursive: true })
      expect(refusal(forms, 'cafe\u0301', 'caf\u00e9')).toThrow()

      // The #94 report: a skill copy under ~/Copies and guidance linked into
      // the different folder ~/copies.
      const home = join(volume, 'home')
      const cwd = fixture()
      const scope = ['--scope', 'user', '--home', home]
      mkdirSync(join(home, 'Copies'), { recursive: true })
      mkdirSync(join(home, '.agents'))
      symlinkSync('../Copies', join(home, '.agents/skills'), 'dir')
      localSkill(cwd)
      expect(run(cwd, 'init', ...scope).code).toBe(0)

      const added = run(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
        ...scope,
      )

      expect(added.stderr).toBe('')
      const copy = join(home, 'Copies/review-check/SKILL.md')
      const before = readFileSync(copy, 'utf8')
      const other = join(home, 'copies/review-check/SKILL.md')
      mkdirSync(join(home, 'copies/review-check'), { recursive: true })
      writeFileSync(other, '')
      mkdirSync(join(home, '.claude'))
      symlinkSync(other, join(home, '.claude/CLAUDE.md'), 'file')

      const result = run(cwd, 'add', 'agent-workflow', ...scope)
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      expect(readFileSync(other, 'utf8')).not.toBe('')
      expect(readFileSync(copy, 'utf8')).toBe(before)
    } finally {
      try {
        if (attached) hdiutil('detach', volume, '-force')
      } finally {
        homesSupport.removeFixtures()
      }
    }
  },
  60000,
)
