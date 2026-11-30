import * as fs from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, spyOn, test } from 'bun:test'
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

  let message: string

  try {
    message = failure(() => readCachedPack(directory, pin))
  } finally {
    read.mockRestore()
  }

  expect(message).toBe('EIO: i/o error, read')
})

test('a cache file that is not UTF-8 still reports invalid UTF-8', () => {
  const directory = join(workspace(), 'cache')
  const pin = pinFor(markdown)
  writeCachedPack(directory, pin, markdown)
  fs.writeFileSync(join(directory, `${pin.sha256}.md`), Buffer.from([0xff]))

  expect(failure(() => readCachedPack(directory, pin))).toContain(
    'it is not valid UTF-8',
  )
})
