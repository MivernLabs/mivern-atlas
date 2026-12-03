import * as fs from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, spyOn, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { readCachedPack, writeCachedPack } from '../../src/lock/index.ts'
import { lockSupport } from '../support/index.ts'

const { removeFixtures, failure, workspace, pinFor } = lockSupport

afterEach(removeFixtures)

const markdown = '# React rules\n\nPrefer server state libraries.\n'

// Issue #53. The read and the UTF-8 decoding once shared one catch, so a
// disk failure reported bytes that do not decode.
test('a read failure of a cache file reports the read error', () => {
  const directory = join(workspace(), 'cache')
  const pin = pinFor(markdown)
  writeCachedPack(directory, pin, markdown)

  const read = spyOn(fs, 'readFileSync').mockImplementation(() => {
    throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' })
  })

  let error: unknown

  try {
    readCachedPack(directory, pin)
  } catch (caught) {
    error = caught
  } finally {
    read.mockRestore()
  }

  const path = join(directory, `${pin.sha256}.md`)

  expect((error as NodeJS.ErrnoException).code).toBe('EIO')

  expect((error as Error).message).toBe(
    `Atlas cannot read the cached file ${portablePath(path)}. EIO: i/o error, read`,
  )
})

test('a cache file that is not UTF-8 still reports invalid UTF-8', () => {
  const directory = join(workspace(), 'cache')
  const pin = pinFor(markdown)
  writeCachedPack(directory, pin, markdown)
  const path = join(directory, `${pin.sha256}.md`)
  fs.writeFileSync(path, Buffer.from([0xff]))

  expect(failure(() => readCachedPack(directory, pin))).toBe(
    `The cached file ${portablePath(path)} is not what its digest promises: it is not valid UTF-8. Move it aside, then rerun your command to fetch the pack again.`,
  )
})
