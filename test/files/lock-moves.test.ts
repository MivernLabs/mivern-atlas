import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { fileIdentity } from '../../src/files/index.ts'
import { moveLockFolder } from '../../src/files/lock-moves.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

const busy = () => Object.assign(new Error('busy'), { code: 'EPERM' })

// A lock folder with its owner file, and where a move puts it.
function lock() {
  const folder = directory('atlas-lock-move-')
  const from = join(folder, '.write-lock')
  mkdirSync(from)
  writeFileSync(join(from, 'owner.json'), '{"pid":1}')

  return { from, to: join(folder, 'aside'), expected: fileIdentity(from)! }
}

// Another command's lock takes the path while the rename waits.
function replace(path: string) {
  rmSync(path, { recursive: true })
  mkdirSync(path)
  writeFileSync(join(path, 'owner.json'), '{"pid":2}')
}

test('a busy move on Windows tries again and moves the expected folder', () => {
  const { from, to, expected } = lock()
  let calls = 0

  const rename = (first: string, second: string) => {
    if (++calls === 1) throw busy()

    renameSync(first, second)
  }

  expect(
    moveLockFolder(from, to, expected, { platform: 'win32', rename }),
  ).toBe('moved')

  expect(calls).toBe(2)
  expect(fileIdentity(to)).toBe(expected)
})

// A folder that replaced the lock between two attempts stays where it is.
test('a busy move stops when another folder takes the path between attempts', () => {
  const { from, to, expected } = lock()

  const rename = () => {
    replace(from)

    throw busy()
  }

  expect(
    moveLockFolder(from, to, expected, { platform: 'win32', rename }),
  ).toBe('changed')

  expect(existsSync(to)).toBe(false)
  expect(existsSync(join(from, 'owner.json'))).toBe(true)
})

// A folder that replaced the lock right before the rename moves, and the
// caller learns that it is not the expected one.
test('a move reports a folder that replaced the lock right before the rename', () => {
  const { from, to, expected } = lock()

  const rename = (first: string, second: string) => {
    replace(first)
    renameSync(first, second)
  }

  expect(
    moveLockFolder(from, to, expected, { platform: 'win32', rename }),
  ).toBe('other')

  expect(fileIdentity(to)).not.toBe(expected)
})

// Other platforms rename an open folder, so a failure there is not one to wait out.
test('a failed move outside Windows does not try again', () => {
  const { from, to, expected } = lock()
  let calls = 0

  const rename = () => {
    calls++

    throw busy()
  }

  expect(() =>
    moveLockFolder(from, to, expected, { platform: 'linux', rename }),
  ).toThrow('busy')

  expect(calls).toBe(1)
})
