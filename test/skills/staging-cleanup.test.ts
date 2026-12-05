import { mkdirSync, renameSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { moveStagingEntry } from '../../src/skills/staging-cleanup.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

test.each([false, true])(
  'staging checks stop a busy move with their own error when the source changes %p',
  (replace) => {
    const parent = directory('atlas-staging-move-')
    const from = join(parent, 'staged')
    const to = join(parent, 'target')
    mkdirSync(from)
    let calls = 0
    const refused = new Error('Check this entry. Run atlas sync again.')
    let thrown: unknown

    try {
      moveStagingEntry(
        {
          from,
          to,
          stagingEntry: from,
          flags: undefined,
          check() {
            if (calls > 0 && !replace) throw refused
          },
        },
        {
          platform: 'win32',
          rename() {
            calls++

            if (replace) {
              renameSync(from, join(parent, 'old'))
              mkdirSync(from)
            }

            throw Object.assign(new Error('busy'), { code: 'WIN32_32' })
          },
        },
      )
    } catch (error) {
      thrown = error
    }

    expect(calls).toBe(1)
    expect(existsSync(to)).toBe(false)

    if (replace)
      expect((thrown as Error).message).toContain(
        'changed during skill recovery',
      )
    else expect(thrown).toBe(refused)
  },
)
