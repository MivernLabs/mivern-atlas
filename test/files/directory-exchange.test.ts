import { join } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  atomicNoReplaceAvailable,
  exchangeDirectories,
  renameDirectoryNoReplace,
} from '../../src/files/index.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

// The release targets each bind a native rename. A failed binding would make
// publication fall back to a checked rename, so these cases call it directly.
const nativePlatform = ['darwin', 'linux', 'win32'].includes(process.platform)

function folders() {
  const base = directory('atlas-exchange-')
  const first = join(base, 'first')
  const second = join(base, 'second')

  for (const [path, text] of [
    [first, 'first\n'],
    [second, 'second\n'],
  ] as const) {
    mkdirSync(path)
    writeFileSync(join(path, 'name.txt'), text)
  }

  return { base, first, second }
}

test.skipIf(!nativePlatform)(
  'the platform binds an atomic no-replace rename',
  () => {
    expect(atomicNoReplaceAvailable()).toBe(true)
  },
)

test('no-replace rename keeps an existing empty folder and moves to a free name', () => {
  const { base, first } = folders()
  const empty = join(base, 'empty')
  mkdirSync(empty)

  expect(() => renameDirectoryNoReplace(first, empty)).toThrow('already exists')

  expect(readdirSync(empty)).toEqual([])
  expect(readFileSync(join(first, 'name.txt'), 'utf8')).toBe('first\n')
  const free = join(base, 'free')
  renameDirectoryNoReplace(first, free)
  expect(readFileSync(join(free, 'name.txt'), 'utf8')).toBe('first\n')
  expect(readdirSync(base).sort()).toEqual(['empty', 'free', 'second'])
})

test.skipIf(!nativePlatform)(
  'exchange swaps two folders where the platform supports it',
  () => {
    const { first, second } = folders()
    const swapped = exchangeDirectories(first, second)

    // Windows has no atomic exchange, so publication uses the journaled swap there.
    expect(swapped).toBe(process.platform !== 'win32')
    const names = swapped ? ['second\n', 'first\n'] : ['first\n', 'second\n']
    expect(readFileSync(join(first, 'name.txt'), 'utf8')).toBe(names[0]!)
    expect(readFileSync(join(second, 'name.txt'), 'utf8')).toBe(names[1]!)
  },
)

test.skipIf(process.platform !== 'win32')(
  'native no-replace rename moves a directory with a Windows path over 260 characters',
  () => {
    const base = directory('atlas-long-rename-')
    const parent = join(base, 'a'.repeat(140), 'b'.repeat(140))
    const first = join(parent, 'first')
    const second = join(parent, 'second')

    mkdirSync(first, { recursive: true })
    writeFileSync(join(first, 'name.txt'), 'content')

    expect(first.length).toBeGreaterThan(260)
    expect(second.length).toBeGreaterThan(260)
    expect(atomicNoReplaceAvailable()).toBe(true)
    renameDirectoryNoReplace(first, second)
    expect(readFileSync(join(second, 'name.txt'), 'utf8')).toBe('content')
    expect(readdirSync(parent)).toEqual(['second'])
  },
)
