import { join } from 'node:path'
import * as fs from 'node:fs'
import { existsSync, readFileSync, lstatSync, readdirSync } from 'node:fs'
import { expect, spyOn } from 'bun:test'
import { createFile } from '../../src/files/index.ts'
import { homesSupport, guidanceSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = guidanceSupport

test.each(['EPERM', 'ENOTSUP', 'EXDEV'])(
  'publishes a scaffold exclusively when hard linking fails with %s',
  (code) => {
    const cwd = fixture()
    const path = join(cwd, 'project.md')

    const unsupported = () => {
      throw Object.assign(new Error('Hard link unavailable'), { code })
    }

    expect(createFile(path, '# Project rules\n', unsupported)).toBe(true)
    expect(createFile(path, '# Concurrent content\n', unsupported)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('# Project rules\n')
    expect(lstatSync(path).nlink).toBe(1)
    expect(readdirSync(cwd)).toEqual(['project.md'])
  },
)

const failing = (code: string) => () => {
  throw Object.assign(new Error(`${code}: injected`), { code })
}

const unlinkable = () => {
  throw Object.assign(new Error('Hard link unavailable'), { code: 'ENOTSUP' })
}

// The staged write and the fallback both call writeFileSync, so a failure
// of the fallback's write lets the first call through.
const fallbackFailures = [
  [
    'its write',
    () => {
      const write = fs.writeFileSync

      return spyOn(fs, 'writeFileSync')
        .mockImplementationOnce(write)
        .mockImplementationOnce(failing('ENOSPC'))
    },
  ],
  [
    'a partial write',
    () => {
      const write = fs.writeFileSync

      return spyOn(fs, 'writeFileSync')
        .mockImplementationOnce(write)
        .mockImplementationOnce((file, data) => {
          write(file, String(data).slice(0, 3))
          failing('ENOSPC')()
        })
    },
  ],
  [
    'its fsync',
    () => spyOn(fs, 'fsyncSync').mockImplementation(failing('ENOSPC')),
  ],
] as const

test.each(fallbackFailures)(
  'a fallback create that fails at %s removes its file',
  (_, inject) => {
    const cwd = fixture()
    const path = join(cwd, 'CLAUDE.md')
    const spy = inject()

    try {
      expect(() => createFile(path, '@AGENTS.md\n', unlinkable)).toThrow(
        /^ENOSPC: injected$/,
      )
    } finally {
      spy.mockRestore()
    }

    expect(readdirSync(cwd)).toEqual([])
  },
)

test('a fallback create reports its write failure over a close failure', () => {
  const cwd = fixture()
  const path = join(cwd, 'CLAUDE.md')
  const fsync = spyOn(fs, 'fsyncSync').mockImplementation(failing('ENOSPC'))
  const close = fs.closeSync

  // Only the close of the fallback's file fails, after its fsync failed.
  const closing = spyOn(fs, 'closeSync').mockImplementation((handle) => {
    close(handle)

    if (fsync.mock.calls.length > 0) failing('EIO')()
  })

  try {
    expect(() => createFile(path, '@AGENTS.md\n', unlinkable)).toThrow(
      /^ENOSPC: injected$/,
    )
  } finally {
    fsync.mockRestore()
    closing.mockRestore()
  }

  expect(readdirSync(cwd)).toEqual([])
})

test('a fallback create keeps a file that replaced its own', () => {
  const cwd = fixture()
  const path = join(cwd, 'CLAUDE.md')

  const fsync = spyOn(fs, 'fsyncSync').mockImplementation(() => {
    fs.renameSync(path, join(cwd, 'moved.md'))
    fs.writeFileSync(path, '# Another program\n')
    failing('ENOSPC')()
  })

  try {
    expect(() => createFile(path, '@AGENTS.md\n', unlinkable)).toThrow(
      /^ENOSPC: injected$/,
    )
  } finally {
    fsync.mockRestore()
  }

  expect(readFileSync(path, 'utf8')).toBe('# Another program\n')
})

test('a fallback file that Atlas cannot remove is named', () => {
  const cwd = fixture()
  const path = join(cwd, 'CLAUDE.md')
  const fsync = spyOn(fs, 'fsyncSync').mockImplementation(failing('ENOSPC'))
  const unlink = spyOn(fs, 'unlinkSync').mockImplementation(failing('EBUSY'))

  try {
    expect(() => createFile(path, '@AGENTS.md\n', unlinkable)).toThrow(
      `ENOSPC: injected. Atlas left an unfinished ${path.replaceAll('\\', '/')}. Delete it, then rerun the command.`,
    )
  } finally {
    fsync.mockRestore()
    unlink.mockRestore()
  }

  expect(existsSync(path)).toBe(true)
})
