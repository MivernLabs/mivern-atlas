import { dirname, join } from 'node:path'
import * as fs from 'node:fs'
import { expect, spyOn } from 'bun:test'
import { createFile, readOptional, replaceFile } from '../../src/files/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = skillsSupport

test('atomic file writes report and preserve unexpected files in their temporary directory', () => {
  const cwd = fixture()
  let temporary: string | undefined

  expect(() =>
    replaceFile(join(cwd, 'guide.md'), 'Guide', () => {
      temporary = join(
        cwd,
        fs.readdirSync(cwd).find((name) => name.startsWith('.atlas-write-'))!,
      )

      fs.writeFileSync(join(temporary, 'keep.txt'), 'Keep this.')
    }),
  ).toThrow('Unexpected entries in temporary write directory')

  expect(fs.readdirSync(temporary!)).toEqual(['keep.txt'])

  expect(fs.readFileSync(join(temporary!, 'keep.txt'), 'utf8')).toBe(
    'Keep this.',
  )
})

test.each([
  ['.atlas/skill-transactions/install.json', true],
  ['.atlas/skill-removals/remove.json', true],
  ['.atlas/skill-installs.json', true],
  ['atlas.skills.json', true],
  ['atlas.skills.lock.json', true],
  ['.atlas/atlas.skills.json', true],
  ['.atlas/atlas.skills.lock.json', true],
  ['AGENTS.md', false],
] as const)('flushes only skill recovery writes at %s', (file, durable) => {
  const path = join(fixture(), file)
  const directory = dirname(path)
  const fsync = fs.fsyncSync
  const calls: { inode: number; content: string | undefined }[] = []

  const sync = spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
    calls.push({ inode: fs.fstatSync(fd).ino, content: readOptional(path) })
    fsync(fd)
  })

  const expected = (previous: string | undefined, next: string) => {
    if (!durable) return []

    return [
      { inode: fs.statSync(path).ino, content: previous },
      ...(process.platform === 'win32'
        ? []
        : [{ inode: fs.statSync(directory).ino, content: next }]),
    ]
  }

  try {
    expect(createFile(path, 'initial')).toBe(true)
    expect(readOptional(path)).toBe('initial')
    expect(calls).toEqual(expected(undefined, 'initial'))
    calls.length = 0

    replaceFile(path, 'updated')
    expect(readOptional(path)).toBe('updated')
    expect(calls).toEqual(expected('initial', 'updated'))
  } finally {
    sync.mockRestore()
  }
})
