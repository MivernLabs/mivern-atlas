import { join } from 'node:path'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { diskCase } from '../../../src/project/scopes/output.ts'
import { homesSupport } from '../../support/index.ts'

const { test, directory } = homesSupport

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

  const expected =
    process.platform === 'win32'
      ? 'kept'
      : process.platform === 'darwin'
        ? 'resolved'
        : 'sensitive'

  expect(diskCase(folder)).toBe(expected)
})

test('diskCase counts an unreadable folder as kept on Windows', () => {
  const missing = join(directory('atlas-disk-case-'), 'missing')

  expect(diskCase(missing, 'win32')).toBe('kept')
  expect(diskCase(missing, 'linux')).toBe('sensitive')
})
