import { join } from 'node:path'
import {
  mkdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { fileIdentity } from '../../src/files/index.ts'
import { renameDirectoryNoReplace } from '../../src/files/directory-exchange.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

// NTFS gives a file the creation time of a file deleted under the same name
// in the same folder a moment before. The renamed file is still the same
// entry, so its identity stays, and it differs from the deleted file's.
test('a file keeps its identity when it moves to a name deleted a moment before', () => {
  const folder = directory('atlas-identity-')
  const name = join(folder, 'a.md')
  const staged = join(folder, 'staged.md')
  writeFileSync(name, 'Old.\n')
  writeFileSync(staged, 'New.\n')
  const deleted = fileIdentity(name)
  const moving = fileIdentity(staged)

  rmSync(name)
  renameSync(staged, name)

  expect(deleted).toBeString()
  expect(fileIdentity(name)).toBe(moving!)
  expect(fileIdentity(name)).not.toBe(deleted!)
})

// A new file under the name of a deleted one is another entry.
test('a file created under a deleted name has its own identity', () => {
  const folder = directory('atlas-identity-')
  const name = join(folder, 'a.md')
  writeFileSync(name, 'Old.\n')
  const deleted = fileIdentity(name)

  rmSync(name)
  writeFileSync(name, 'New.\n')

  expect(fileIdentity(name)).not.toBe(deleted!)
})

// Identity reads the entry at the path, as lstat does, so a link and the
// folder it leads to differ. A missing path has none.
test('identity names a folder and a link to it apart and a missing path not at all', () => {
  const folder = directory('atlas-identity-')
  const target = join(folder, 'target')
  const link = join(folder, 'link')
  mkdirSync(target)
  symlinkSync(target, link, 'dir')

  expect(fileIdentity(target)).toBeString()
  expect(fileIdentity(link)).toBeString()
  expect(fileIdentity(link)).not.toBe(fileIdentity(target)!)
  expect(fileIdentity(target)).toBe(fileIdentity(target)!)
  expect(fileIdentity(join(folder, 'missing'))).toBeUndefined()
  expect(fileIdentity(join(folder, 'missing', 'deeper'))).toBeUndefined()
})

// takeLock reads the identity of the folder it built before it renames the
// folder to the lock path, so the identity must survive that rename: the
// file ID on Windows, the device, inode and birth time elsewhere, and on
// Linux ext filesystems also the file handle.
test('a lock folder keeps its identity through the no-replace rename', () => {
  const folder = directory('atlas-identity-')
  const built = join(folder, '.atlas-lock-built')
  const lock = join(folder, '.write-lock')
  mkdirSync(built)
  writeFileSync(join(built, 'owner.json'), '{"pid":1}')
  const identity = fileIdentity(built)
  renameDirectoryNoReplace(built, lock)

  expect(identity).toBeDefined()
  expect(fileIdentity(lock)).toBe(identity)
})

// Windows strips a trailing dot when it parses a plain path, but not a
// namespaced one. Both Windows calls read the namespaced path, so a name
// with the dot is missing even next to the entry without it.
test('a name with a trailing dot or space is not the entry without it', () => {
  const folder = directory('atlas-identity-')
  mkdirSync(join(folder, 'review'))

  expect(fileIdentity(join(folder, 'review.'))).toBeUndefined()
  expect(fileIdentity(join(folder, 'review '))).toBeUndefined()
})
