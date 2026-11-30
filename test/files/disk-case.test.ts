import { join } from 'node:path'
import {
  chmodSync,
  lstatSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { diskCase, folderCase } from '../../src/files/index.ts'
import { homesSupport, withoutAttributes } from '../support/index.ts'

const { test, directory } = homesSupport

// What the default disk of each system's temp folder gives.
const expected =
  process.platform === 'win32'
    ? 'kept'
    : process.platform === 'darwin'
      ? 'resolved'
      : 'sensitive'

// A dangling link lstats the same in both spellings on a disk that ignores
// case, and neither spelling resolves, so it says nothing about the disk.
function linkOnly() {
  const folder = directory('atlas-disk-case-')
  symlinkSync(join(folder, 'missing'), join(folder, 'Dangling'))

  return folder
}

test('diskCase finds no probe in a folder that holds only a link', () => {
  const folder = linkOnly()

  expect(diskCase(folder, 'win32')).toBe('kept')
  expect(diskCase(folder, 'linux')).toBe('sensitive')
  expect(diskCase(folder, 'darwin')).toBe('sensitive')
})

// The fixture disk decides the expected rule, because a Mac can hold its
// temporary folder on a case-sensitive volume.
test('diskCase probes a real entry and skips the link next to it', () => {
  const folder = linkOnly()
  writeFileSync(join(folder, 'atlas.json'), '{}')
  mkdirSync(join(folder, 'Notes'))
  const ignoresCase = existsSync(join(folder, 'ATLAS.JSON'))

  const expected = !ignoresCase
    ? 'sensitive'
    : process.platform === 'darwin'
      ? 'resolved'
      : 'kept'

  expect(diskCase(folder)).toBe(expected)
})

// A disk that folds ASCII can keep ı and I, or ß and SS, apart, so the probe
// swaps only the ASCII letters of such an entry. Yazılım catches a full
// Unicode swap on APFS, and Straße catches it on NTFS.
test.each(['Yazılım', 'Straße'])(
  'diskCase reads a folder whose only entry is %s',
  (name) => {
    const folder = directory('atlas-disk-case-')
    mkdirSync(join(folder, name))

    expect(diskCase(folder)).toBe(expected)
  },
)

test('diskCase counts an unreadable folder as kept on Windows', () => {
  const missing = join(directory('atlas-disk-case-'), 'missing')

  expect(diskCase(missing, 'win32')).toBe('kept')
  expect(diskCase(missing, 'linux')).toBe('sensitive')
})

// The overlap check can still read a folder that holds only links, because
// lstat reads a link as itself in both spellings. diskCase cannot resolve a
// link, so it keeps its own default.
test('folderCase falls back to a link when the folder holds nothing else', () => {
  const folder = linkOnly()

  expect(folderCase(folder)).toEqual({
    entry: 'Dangling',
    swapped: 'dANGLING',
    folds: lstatFolds(folder),
    link: true,
  })
})

// Whether the other spelling finds the dangling link, which only lstat
// reads.
function lstatFolds(folder: string) {
  return (
    lstatSync(join(folder, 'dANGLING'), { throwIfNoEntry: false }) !== undefined
  )
}
// Root reads every folder, and Windows ignores mode bits.
const skipPermissions = process.getuid?.() === 0 || process.platform === 'win32'

// Atlas may list a folder with mode 0444 but may not read its entries'
// attributes, so the probe tells nothing about the disk.
test.skipIf(skipPermissions)(
  'diskCase leaves the rule unknown when it may not read the probe',
  () => {
    const folder = directory('atlas-disk-case-')
    writeFileSync(join(folder, 'atlas.json'), '{}')
    chmodSync(folder, 0o444)

    try {
      expect(diskCase(folder)).toBe('sensitive')
    } finally {
      chmodSync(folder, 0o755)
    }
  },
)

// The rule of the disk that holds the fixture folders, read from a folder
// with a lettered entry.
function fixtureRule() {
  const folder = directory('atlas-disk-case-')
  writeFileSync(join(folder, 'atlas.json'), '{}')

  return diskCase(folder)
}

// NTFS and Linux casefold set the rule for each folder, so a folder that
// holds only 2024 says nothing, and the folder above it says nothing about
// it either.
test('diskCase gives a folder without lettered entries the unknown rule', () => {
  const folder = join(directory('atlas-disk-case-'), 'Backup')
  mkdirSync(join(folder, '2024'), { recursive: true })

  expect(diskCase(folder, 'linux')).toBe('sensitive')
  expect(diskCase(folder, 'darwin')).toBe('sensitive')
  expect(diskCase(folder, 'win32')).toBe('kept')
})

// The listing of a real folder, with each entry marked as a link or not.
function listing(folder: string) {
  return readdirSync(folder, { withFileTypes: true }).map((entry) => ({
    name: entry.name,
    link: entry.isSymbolicLink(),
  }))
}

// An interrupted install's staging folder, renamed in case, next to a file.
function stagingFolder() {
  const folder = directory('atlas-disk-case-')
  writeFileSync(join(folder, '.atlas-staging-a0'), '')
  mkdirSync(join(folder, '.atlas-staging-Review-Check.a0'))

  return folder
}

// Only a disk that reads case can list two names that differ only in case.
// Two hard links with such names share one identity, so their identities
// must not decide the rule. The listing stands for that disk here.
test('diskCase reads case in a folder that lists a name in both cases', () => {
  const folder = stagingFolder()

  const list = () => [
    { name: '.ATLAS-STAGING-A0', link: false },
    ...listing(folder),
  ]

  expect(diskCase(folder, 'darwin', list)).toBe('sensitive')
  expect(diskCase(folder, 'win32', list)).toBe('sensitive')
})

// The same check on a real disk that reads case.
const readsCase = fixtureRule() === 'sensitive'

test.skipIf(!readsCase)(
  'diskCase reads case in a folder that holds hard links named in both cases',
  () => {
    const folder = stagingFolder()

    linkSync(
      join(folder, '.atlas-staging-a0'),
      join(folder, '.ATLAS-STAGING-A0'),
    )

    expect(diskCase(folder, 'darwin')).toBe('sensitive')
  },
)

// The dotless i swaps to I, which swaps to i, and a disk that ignores case
// can hold both ı and I. So the pair says nothing, and the probe I decides.
test('diskCase ignores a pair of names that do not swap back', () => {
  const folder = directory('atlas-disk-case-')
  writeFileSync(join(folder, 'I'), '')
  const list = () => [{ name: '\u0131', link: false }, ...listing(folder)]

  expect(diskCase(folder, process.platform, list)).toBe(diskCase(folder))
})

// An entry can vanish after the listing, so Atlas reads no identity for it.
// The listing names such an entry first here, and diskCase must then try
// the next probe instead of falling back to the unknown rule.
test('diskCase tries the next probe when it cannot read the first', () => {
  const folder = directory('atlas-disk-case-')
  writeFileSync(join(folder, 'atlas.json'), '{}')
  const list = () => [{ name: 'Vanished', link: false }, ...listing(folder)]

  expect(diskCase(folder, 'win32', list)).toBe(diskCase(folder))
  expect(diskCase(folder, 'linux', list)).toBe(diskCase(folder))
})

// Only macOS has ACL entries that deny reading an entry's attributes, and
// root reads every entry.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

test.skipIf(skipAttributes)(
  'diskCase tries the next probe when it may not read the first one',
  () => {
    const folder = directory('atlas-disk-case-')
    const hidden = join(folder, 'Notes')
    mkdirSync(hidden)
    writeFileSync(join(folder, 'atlas.json'), '{}')
    const expected = diskCase(folder)

    const list = () => [
      { name: 'Notes', link: false },
      { name: 'atlas.json', link: false },
    ]

    withoutAttributes([hidden], () => {
      expect(diskCase(folder, 'win32', list)).toBe(expected)
    })
  },
)
