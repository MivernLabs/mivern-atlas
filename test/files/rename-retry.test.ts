import { expect, spyOn, test } from 'bun:test'
import { busy, retryRename } from '../../src/files/rename-retry.ts'

const failure = (code: string) => Object.assign(new Error(code), { code })
const windows = { platform: 'win32' } as const

test.each(['EPERM', 'EACCES', 'EBUSY', 'WIN32_5', 'WIN32_32'])(
  'retries %s on Windows after checking again',
  (code) => {
    const calls: string[] = []

    expect(
      retryRename(
        () => {
          calls.push('rename')

          if (calls.length === 2) throw failure(code)
        },
        () => {
          calls.push('check')

          return true
        },
        windows,
      ),
    ).toBe(true)

    expect(calls).toEqual(['check', 'rename', 'check', 'rename'])
    expect(busy(failure(code), 'win32')).toBe(true)
    expect(busy(failure(code), 'darwin')).toBe(false)
  },
)

test.each([true, false])(
  'tries once at the deadline, with final success %p',
  (succeeds) => {
    let now = 0
    const clock = spyOn(performance, 'now').mockImplementation(() => now)

    const sleep = spyOn(Bun, 'sleepSync').mockImplementation((delay) => {
      now += delay
    })

    const first = failure('EPERM')
    const repeats = failure('EBUSY')
    let calls = 0
    let thrown: unknown

    try {
      retryRename(
        () => {
          if (++calls === 1) throw first
          if (now < 3000 || !succeeds) throw repeats
        },
        () => {
          if (calls === 0) now = 2000

          return true
        },
        windows,
      )
    } catch (error) {
      thrown = error
    } finally {
      sleep.mockRestore()
      clock.mockRestore()
    }

    expect(now).toBe(3000)
    expect(calls).toBeGreaterThan(1)
    expect(thrown).toBe(succeeds ? undefined : first)
  },
)

test.each([
  ['win32', 'ENOENT'],
  ['linux', 'EPERM'],
  ['darwin', 'EPERM'],
] as const)(
  'throws %s errors without retry when the code is %s',
  (platform, code) => {
    let calls = 0
    const error = failure(code)
    let thrown: unknown

    try {
      retryRename(
        () => {
          calls++
          throw error
        },
        () => true,
        { platform },
      )
    } catch (caught) {
      thrown = caught
    }

    expect(calls).toBe(1)
    expect(thrown).toBe(error)
  },
)

test('a false check stops the move between attempts', () => {
  let calls = 0

  expect(
    retryRename(
      () => {
        calls++
        throw failure('EBUSY')
      },
      () => calls === 0,
      windows,
    ),
  ).toBe(false)

  expect(calls).toBe(1)
})
