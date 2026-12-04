import { win32 } from 'node:path'
import { expect, test } from 'bun:test'
import { canCreateWindowsSubdirectory } from '../../src/files/windows-directory-access.ts'

const folder = win32
  .join('C:\\', 'project', '.atlas')
  .split(win32.sep)
  .join('/')

test.each([3, 32, 4393])(
  'names the write lock parent on Windows error %i',
  (code) => {
    const kernel = {
      open: () => -1n,
      close: () => {},
      lastError: () => code,
    }

    expect(() => canCreateWindowsSubdirectory(folder, kernel)).toThrow(
      `Atlas cannot check write lock access at "${folder}". Windows reported error ${code}.`,
    )
  },
)

test.each([5, 19])('returns false for Windows permission error %i', (code) => {
  const allowed = canCreateWindowsSubdirectory(folder, {
    open: () => -1n,
    close: () => {},
    lastError: () => code,
  })

  expect(allowed).toBe(false)
})
