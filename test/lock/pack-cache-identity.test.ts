import * as fs from 'node:fs'
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import {
  planCachedPackRemoval,
  readCachedPack,
  writeCachedPack,
} from '../../src/lock/index.ts'
import { WindowsFileIdError } from '../../src/files/index.ts'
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

  // The removal step compares identities on every platform, so it must stop
  // when it cannot read one and keep the file.
  test('the removal keeps a cache file whose identity fails at removal time', () => {
    const { directory, pin, path } = cached()
    let removing = false

    const identify = () => {
      if (removing) throw new Error('the drive gives no file ID')

      return 'planned'
    }

    const remove = planCachedPackRemoval(directory, pin, { identify })
    removing = true

    // Windows starts the reason with a capital letter as its own sentence.
    expect(failure(() => remove!())).toMatch(/the drive gives no file ID/i)
    expect(existsSync(path)).toBe(true)
  })

  // Issue #52. The plan once verified the content and read the identity in a
  // second step, so a file that replaced the verified one with the same
  // content in between had its identity recorded, and the removal deleted
  // it. The swap here runs right after the plan's verified read closes its
  // descriptor.
  test('the removal keeps a cache file replaced with the same content right after the planned read', () => {
    const { directory, pin, path } = cached()
    const replacement = join(directory, 'replacement')
    const close = fs.closeSync
    let swapped = false

    const spy = spyOn(fs, 'closeSync').mockImplementation((fd) => {
      close(fd)

      if (swapped) return

      swapped = true
      writeFileSync(replacement, markdown)
      renameSync(replacement, path)
    })

    let remove: ReturnType<typeof planCachedPackRemoval>

    try {
      remove = planCachedPackRemoval(directory, pin)
    } finally {
      spy.mockRestore()
    }

    expect(swapped).toBe(true)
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

      const identify = (path: string) => {
        throw new WindowsFileIdError(path, 'Windows reported error 87')
      }

      const read = failure(() => readCachedPack(directory, pin, { identify }))

      const removal = failure(() =>
        planCachedPackRemoval(directory, pin, { identify }),
      )

      for (const message of [read, removal]) {
        expect(message).toContain(
          'Atlas cannot read the Windows file ID of the cached file',
        )

        // The message names the short reason, not the advice that the
        // skill message gives.
        expect(message).toContain(
          'Then rerun the command. Windows reported error 87.',
        )

        expect(message).not.toContain('folders it created')
      }
    },
  )

  // The descriptor check ties the open file to the entry that lstat found.
  // An identity that stays the same across the open cannot show that,
  // because Atlas reads the identity through the path.
  test('a read reports a cache file replaced with the same content after lstat', () => {
    const { directory, pin, path } = cached()
    const replacement = join(directory, 'replacement')
    let calls = 0

    const identify = () => {
      if (calls++ === 0) {
        writeFileSync(replacement, markdown)
        rmSync(path)
        renameSync(replacement, path)
      }

      return 'same'
    }

    expect(
      failure(() => readCachedPack(directory, pin, { identify })),
    ).toContain('it changed while being read')
  })

  // The read compares the identity before it opens the file and after the
  // descriptor checks, because the 64-bit index that stat reports on
  // Windows is not unique on ReFS, and the removal needs that identity.
  test('a read reports a cache file whose identity changed while Atlas read it', () => {
    const { directory, pin } = cached()
    let calls = 0
    const identify = () => `id-${calls++}`

    expect(
      failure(() => readCachedPack(directory, pin, { identify })),
    ).toContain('it changed while being read')
  })

  // The second identity check runs before Atlas decodes the bytes. So a
  // file that changed while Atlas read it reports the change, not a fault in
  // bytes that Atlas cannot tie to the entry.
  test('a read reports a changed identity before it decodes the bytes', () => {
    const { directory, pin, path } = cached()
    writeFileSync(path, Buffer.from([0xff, 0xfe, 0xfd]))
    let calls = 0
    const identify = () => (calls++ === 0 ? 'a' : 'b')

    const message = failure(() => readCachedPack(directory, pin, { identify }))

    expect(message).toContain('it changed while being read')
    expect(message).not.toContain('it is not valid UTF-8')
  })

  test('a read returns the verified content with the real identity', () => {
    const { directory, pin } = cached()

    expect(readCachedPack(directory, pin)).toBe(markdown.trim())
  })
})
