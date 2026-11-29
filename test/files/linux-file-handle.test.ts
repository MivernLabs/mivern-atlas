import { join } from 'node:path'
import { lstatSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { fileIdentity } from '../../src/files/index.ts'
import { linuxFileHandle } from '../../src/files/linux-file-handle.ts'
import { homesSupport, linuxHandlesInTmp } from '../support/index.ts'

const { test, directory } = homesSupport

const handlesSupported = linuxHandlesInTmp()

function handle(path: string): string {
  const found = linuxFileHandle(path)

  if (found.kind !== 'found') throw new Error(`No file handle for ${path}.`)

  return found.value
}

// Ext gives a freed inode to the next file it creates, often within the same
// timestamp tick. The handle holds the inode generation, which changes.
test.skipIf(!handlesSupported)(
  'a file that replaces another at a reused inode has its own identity',
  () => {
    const folder = directory('atlas-handle-')
    const name = join(folder, 'a.md')
    writeFileSync(name, 'Old.\n')

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const deleted = { ino: lstatSync(name).ino, handle: handle(name) }
      const identity = fileIdentity(name)

      rmSync(name)
      writeFileSync(name, 'New.\n')

      if (lstatSync(name).ino !== deleted.ino) continue

      expect(handle(name)).not.toBe(deleted.handle)
      expect(fileIdentity(name)).not.toBe(identity!)

      return
    }

    throw new Error('Ext did not reuse the inode in 100 attempts.')
  },
)

test.skipIf(!handlesSupported)(
  'the handle and identity of a symlink do not follow the link',
  () => {
    const folder = directory('atlas-handle-')
    const target = join(folder, 'target.md')
    const link = join(folder, 'link')
    writeFileSync(target, 'Target.\n')
    symlinkSync(target, link, 'file')

    expect(handle(link)).not.toBe(handle(target))
    expect(fileIdentity(link)).toBeString()
    expect(fileIdentity(link)).not.toBe(fileIdentity(target)!)
  },
)

test.skipIf(!handlesSupported)(
  'a dangling symlink has a handle and an identity',
  () => {
    const folder = directory('atlas-handle-')
    const link = join(folder, 'link')
    symlinkSync(join(folder, 'missing'), link, 'file')

    expect(linuxFileHandle(link).kind).toBe('found')
    expect(fileIdentity(link)).toBeString()

    expect(linuxFileHandle(join(folder, 'missing'))).toEqual({
      kind: 'missing',
    })
  },
)

test.skipIf(!handlesSupported)(
  'two reads of an entry give the same handle and identity',
  () => {
    const folder = directory('atlas-handle-')
    const name = join(folder, 'a.md')
    writeFileSync(name, 'Same.\n')

    expect(handle(name)).toBe(handle(name))
    expect(fileIdentity(name)).toBeString()
    expect(fileIdentity(name)).toBe(fileIdentity(name)!)
    expect(handle(folder)).toBe(handle(folder))
    expect(fileIdentity(folder)).toBe(fileIdentity(folder)!)
  },
)
