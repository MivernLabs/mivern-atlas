import { join } from 'node:path'
import { constants } from 'node:os'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
// These cases check private mappings and the musl binding, which the public
// files entry does not expose.
import {
  posixOutcome,
  syscallRenames,
  windowsRenameError,
} from '../../src/files/native-rename.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport
const { EEXIST, ENOTEMPTY, EINVAL, ENOSYS, EACCES } = constants.errno

test('a failed POSIX rename maps errno to its outcome', () => {
  expect(posixOutcome('renamed')).toBe('renamed')
  expect(posixOutcome({ errno: EEXIST })).toBe('exists')
  expect(posixOutcome({ errno: ENOTEMPTY })).toBe('exists')
  expect(posixOutcome({ errno: EINVAL })).toBe('unsupported')
  expect(posixOutcome({ errno: ENOSYS })).toBe('unsupported')

  expect(posixOutcome({ errno: EACCES })).toEqual({
    error: `The system reported errno ${EACCES}.`,
    code: 'EACCES',
  })
})

test('a failed POSIX rename that leaves errno at 0 is an error', () => {
  expect(posixOutcome({ errno: 0 })).toEqual({
    error: 'The rename failed and the system gave no error code.',
  })
})

test('Windows rename errors name the cause and keep the code', () => {
  expect(windowsRenameError(5)).toContain('Windows denied access (error 5).')
  expect(windowsRenameError(5)).toContain('editor or antivirus')
  expect(windowsRenameError(32)).toContain('in use')
  expect(windowsRenameError(32)).toContain('Windows error 32')
  expect(windowsRenameError(1234)).toBe('Windows reported error 1234.')
})

test.skipIf(process.platform !== 'linux')(
  'the syscall renameat2 binding refuses an existing destination and exchanges folders',
  () => {
    const renames = syscallRenames()

    if (!renames) throw new Error(`No renameat2 syscall for ${process.arch}.`)

    const base = directory('atlas-syscall-rename-')
    const first = join(base, 'first')
    const second = join(base, 'second')

    for (const [path, text] of [
      [first, 'first\n'],
      [second, 'second\n'],
    ] as const) {
      mkdirSync(path)
      writeFileSync(join(path, 'name.txt'), text)
    }

    expect(renames.noReplace(first, second)).toBe('exists')
    expect(readFileSync(join(second, 'name.txt'), 'utf8')).toBe('second\n')
    expect(renames.exchange!(first, second)).toBe('renamed')
    expect(readFileSync(join(first, 'name.txt'), 'utf8')).toBe('second\n')
    expect(readFileSync(join(second, 'name.txt'), 'utf8')).toBe('first\n')
    const free = join(base, 'free')
    expect(renames.noReplace(first, free)).toBe('renamed')
    expect(readFileSync(join(free, 'name.txt'), 'utf8')).toBe('second\n')
    expect(readdirSync(base).sort()).toEqual(['free', 'second'])
  },
)
