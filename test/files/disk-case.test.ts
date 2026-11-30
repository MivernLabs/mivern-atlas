import { join } from 'node:path'
import {
  chmodSync,
  lstatSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { diskCase, folderCase, volumeCase } from '../../src/files/index.ts'
import { homesSupport } from '../support/index.ts'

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

// A folder that holds only 2024 gives no probe. On a disk that ignores case,
// it must still get that disk's rule, as every other folder there does.
test('volumeCase gives a folder without lettered entries the rule of its volume', () => {
  const folder = join(directory('atlas-disk-case-'), 'Backup')
  mkdirSync(join(folder, '2024'), { recursive: true })
  const rule = volumeCase()

  expect(rule(join(folder, '2024'))).toBe(fixtureRule())
  expect(rule(folder)).toBe(fixtureRule())
})

test('volumeCase leaves the rule unknown when Atlas cannot read the volume', () => {
  const missing = join(directory('atlas-disk-case-'), 'missing')

  expect(volumeCase('win32')(missing)).toBe('kept')
  expect(volumeCase('linux')(missing)).toBe('sensitive')
})

test.skipIf(skipPermissions)(
  'volumeCase leaves the rule unknown when it may not read the first probe',
  () => {
    const folder = directory('atlas-disk-case-')
    writeFileSync(join(folder, 'atlas.json'), '{}')
    chmodSync(folder, 0o444)

    try {
      expect(volumeCase('linux')(folder)).toBe('sensitive')
      expect(volumeCase('win32')(folder)).toBe('kept')
    } finally {
      chmodSync(folder, 0o755)
    }
  },
)
