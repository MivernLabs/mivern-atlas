import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  planCachedPackRemoval,
  readCachedPack,
  writeCachedPack,
} from '../../src/lock/index.ts'
import { lockSupport } from '../support/index.ts'

const { removeFixtures, failure, workspace, pinFor } = lockSupport

afterEach(removeFixtures)

const windows = process.platform === 'win32'
const markdown = '# React rules\n\nPrefer server state libraries.\n'

function cached() {
  const directory = join(workspace(), 'cache')
  const pin = pinFor(markdown)
  writeCachedPack(directory, pin, markdown)

  return { directory, pin, path: join(directory, `${pin.sha256}.md`) }
}

describe('pack cache identity', () => {
  // The removal compares the identity it planned with the one it finds,
  // so a file that another one replaced stays.
  test('the removal keeps a cache file whose identity changed after planning', () => {
    const { directory, pin, path } = cached()
    let replaced = false
    const identify = () => (replaced ? 'other' : 'planned')
    const remove = planCachedPackRemoval(directory, pin, { identify })
    replaced = true

    expect(failure(() => remove!())).toContain('changed during removal')
    expect(existsSync(path)).toBe(true)
  })

  // The real identity on each platform: device, inode and birth time on
  // POSIX, and the volume and 128-bit file ID on Windows.
  test('the removal keeps a cache file replaced with the same content', () => {
    const { directory, pin, path } = cached()
    const remove = planCachedPackRemoval(directory, pin)
    rmSync(path)
    writeFileSync(path, markdown)

    expect(failure(() => remove!())).toContain('changed during removal')
    expect(existsSync(path)).toBe(true)
  })

  test('the removal deletes an unchanged cache file', () => {
    const { directory, pin, path } = cached()
    planCachedPackRemoval(directory, pin)!()

    expect(existsSync(path)).toBe(false)
  })

  // Windows gives no file ID on some network shares. Atlas then cannot show
  // that the file stayed the same, so it stops instead of reading it.
  test.skipIf(!windows)(
    'a read stops when Windows gives no file ID for a cache file',
    () => {
      const { directory, pin } = cached()

      const identify = () => {
        throw new Error('Atlas cannot read the Windows file ID')
      }

      expect(
        failure(() => readCachedPack(directory, pin, { identify })),
      ).toContain('Atlas cannot read the Windows file ID of the cached file')

      expect(
        failure(() => planCachedPackRemoval(directory, pin, { identify })),
      ).toContain('Atlas cannot read the Windows file ID of the cached file')
    },
  )

  // On Windows the read compares the file ID before it opens the file and
  // after it reads it, because the 64-bit index that stat reports is not
  // unique on ReFS.
  test.skipIf(!windows)(
    'a read reports a cache file whose Windows file ID changed while Atlas read it',
    () => {
      const { directory, pin } = cached()
      let calls = 0
      const identify = () => `id-${calls++}`

      expect(
        failure(() => readCachedPack(directory, pin, { identify })),
      ).toContain('it changed while being read')
    },
  )

  test('a read returns the verified content with the real identity', () => {
    const { directory, pin } = cached()

    expect(readCachedPack(directory, pin)).toBe(markdown.trim())
  })
})
