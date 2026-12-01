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

// What the disk of the fixture folders gives. A Mac can hold its temporary
// folder on a case-sensitive volume, so the disk decides, not the platform.
const expected = fixtureExpectation()

function fixtureExpectation() {
  const folder = directory('atlas-disk-case-')
  writeFileSync(join(folder, 'atlas.json'), '{}')

  if (!existsSync(join(folder, 'ATLAS.JSON'))) return 'sensitive'

  return process.platform === 'darwin' ? 'resolved' : 'kept'
}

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

test('diskCase probes a real entry and skips the link next to it', () => {
  const folder = linkOnly()
  writeFileSync(join(folder, 'atlas.json'), '{}')
  mkdirSync(join(folder, 'Notes'))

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

// Only a disk that reads case can list two names that differ only in case.
// Two hard links with such names share one inode, so the inode must not
// decide the rule. The folder holds only the pair, so the probe is one of
// them.
const readsCase = expected === 'sensitive'

test.skipIf(!readsCase)(
  'diskCase reads case in a folder that holds hard links named in both cases',
  () => {
    const folder = directory('atlas-disk-case-')
    writeFileSync(join(folder, '.atlas-staging-a0'), '')

    linkSync(
      join(folder, '.atlas-staging-a0'),
      join(folder, '.ATLAS-STAGING-A0'),
    )

    expect(folderCase(folder)?.folds).toBe(false)
    expect(diskCase(folder, 'darwin')).toBe('sensitive')
  },
)

// Only macOS has ACL entries that deny reading an entry's attributes, and
// root reads every entry.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

// Every entry but the last one in the listing hides its attributes, so the
// probe must pass over each of them.
test.skipIf(skipAttributes)(
  'diskCase tries the next probe when it may not read the first one',
  () => {
    const folder = directory('atlas-disk-case-')

    for (const name of ['Notes', 'Drafts', 'Archive', 'Media'])
      mkdirSync(join(folder, name))

    writeFileSync(join(folder, 'atlas.json'), '{}')
    const expected = diskCase(folder)
    const listed = readdirSync(folder)
    const hidden = listed.slice(0, -1).map((name) => join(folder, name))

    withoutAttributes(hidden, () => {
      expect(diskCase(folder)).toBe(expected)
    })
  },
)
