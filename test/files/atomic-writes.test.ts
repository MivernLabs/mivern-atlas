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
  fs.mkdirSync(directory, { recursive: true })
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

test.each(process.platform === 'win32' ? ['file'] : ['file', 'directory'])(
  'propagates an fsync failure on the %s and removes the staged folder',
  (target) => {
    const directory = fixture()
    const path = join(directory, 'atlas.skills.json')
    fs.writeFileSync(path, 'original')

    const failure = Object.assign(new Error('EIO: fsync failed'), {
      code: 'EIO',
    })

    const fsync = fs.fsyncSync

    const sync = spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      if (fs.fstatSync(fd).isDirectory() === (target === 'directory'))
        throw failure

      fsync(fd)
    })

    try {
      expect(() => replaceFile(path, 'updated')).toThrow(failure)
      expect(fs.readdirSync(directory)).toEqual(['atlas.skills.json'])

      expect(readOptional(path)).toBe(
        target === 'file' ? 'original' : 'updated',
      )
    } finally {
      sync.mockRestore()
    }
  },
)

test.each(process.platform === 'win32' ? [] : ['EINVAL', 'ENOTSUP'])(
  'publishes on a mount that returns %s for directory fsync',
  (code) => {
    const path = join(fixture(), 'atlas.skills.json')
    const fsync = fs.fsyncSync
    let directoryFlushes = 0

    const sync = spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      if (fs.fstatSync(fd).isDirectory()) {
        directoryFlushes++
        throw Object.assign(new Error('Directory fsync unsupported'), { code })
      }

      fsync(fd)
    })

    try {
      replaceFile(path, 'updated')
      expect(directoryFlushes).toBe(1)
      expect(readOptional(path)).toBe('updated')
      expect(fs.readdirSync(dirname(path))).toEqual(['atlas.skills.json'])
    } finally {
      sync.mockRestore()
    }
  },
)

test.each(['skill-transactions', 'skill-removals'])(
  'flushes .atlas before the first journal in %s',
  (name) => {
    const state = join(fixture(), '.atlas')
    const directory = join(state, name)
    const first = join(directory, 'first.json')
    fs.mkdirSync(state)
    const stateInode = fs.statSync(state).ino
    const fsync = fs.fsyncSync
    const calls: string[] = []

    const sync = spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      const entry = fs.fstatSync(fd)

      if (entry.isDirectory() && entry.ino === stateInode) {
        expect(fs.statSync(directory).isDirectory()).toBe(true)
        expect(readOptional(first)).toBeUndefined()
        calls.push('state directory')
      } else {
        calls.push(entry.isDirectory() ? 'journal directory' : 'journal')
      }

      fsync(fd)
    })

    try {
      expect(createFile(first, 'first')).toBe(true)
      expect(createFile(join(directory, 'second.json'), 'second')).toBe(true)

      expect(calls).toEqual(
        process.platform === 'win32'
          ? ['journal', 'journal']
          : [
              'state directory',
              'journal',
              'journal directory',
              'journal',
              'journal directory',
            ],
      )
    } finally {
      sync.mockRestore()
    }
  },
)
