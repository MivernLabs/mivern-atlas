import { expect, test } from 'bun:test'
import { windowsIdentity } from '../../src/files/file-identity.ts'
import {
  type FileIdCalls,
  windowsFileId,
} from '../../src/files/windows-file-id.ts'

const fileNotFound = 2

// Windows calls that fail the first failures opens and report whether an
// entry is at the path after each failure. Every handle that opens reads the
// ID 0x11 bytes on volume 7.
function calls(options: { failures: number; exists: boolean[] }) {
  const log = { opens: 0, closed: [] as bigint[] }
  let checks = 0

  const fake: FileIdCalls = {
    open() {
      log.opens++

      return log.opens > options.failures ? 40n + BigInt(log.opens) : undefined
    },
    readId(_, info) {
      info.writeBigUInt64LE(7n, 0)
      info.fill(0x11, 8)

      return true
    },
    close: (handle) => void log.closed.push(handle),
    lastError: () => fileNotFound,
    exists: () => options.exists[checks++] ?? true,
  }

  return { fake, log }
}

// Another command removed the lock folder and created a new one between the
// failed open and lstat, as contending commands do. Atlas opens it again and
// reads the new folder's ID from the handle.
test('windowsFileId opens an entry again when it appears after a failed open', () => {
  const { fake, log } = calls({ failures: 2, exists: [true, true] })

  expect(windowsFileId('C:\\work\\.atlas\\.write-lock', fake)).toEqual({
    volume: 7n,
    id: '11'.repeat(16),
  })

  expect(log.opens).toBe(3)
  expect(log.closed).toEqual([43n])
})

test('windowsFileId reports a missing entry when lstat finds none after a failed open', () => {
  const { fake, log } = calls({ failures: 1, exists: [false] })

  expect(windowsFileId('C:\\work\\.atlas\\.write-lock', fake)).toBeUndefined()
  expect(log.opens).toBe(1)
})

test('windowsFileId reports a missing entry that went away between retries', () => {
  const { fake, log } = calls({ failures: 5, exists: [true, true, false] })

  expect(windowsFileId('C:\\work\\.atlas\\.write-lock', fake)).toBeUndefined()
  expect(log.opens).toBe(3)
})

// An entry that stays and never opens has no ID Atlas can read, so the
// command stops after a bounded number of opens instead of treating it as
// missing.
test('windowsFileId stops after five failed opens while the entry exists', () => {
  const { fake, log } = calls({ failures: Infinity, exists: [] })

  expect(() => windowsFileId('C:\\work\\.atlas\\.write-lock', fake)).toThrow(
    /^Atlas cannot read the Windows file ID of .+write-lock: Windows reported error 2\./,
  )

  expect(log.opens).toBe(5)
  expect(log.closed).toEqual([])
})

// ReFS file IDs use all 128 bits of FILE_ID_INFO. Two IDs that differ only in
// the upper 64 bits name different entries, so their identities differ too.
test('windowsFileId and the identity keep the upper 64 bits of a file ID', () => {
  const lower = Buffer.from('0123456789abcdef', 'hex')

  const read = (upper: string) =>
    windowsFileId('C:\\work\\a.md', {
      open: () => 40n,
      readId(_, info) {
        info.writeBigUInt64LE(7n, 0)
        lower.copy(info, 8)
        Buffer.from(upper, 'hex').copy(info, 16)

        return true
      },
      close() {},
      lastError: () => 0,
      exists: () => true,
    })

  const first = read('0000000000000001')
  const second = read('8000000000000000')

  expect(first).toEqual({ volume: 7n, id: '0123456789abcdef0000000000000001' })
  expect(second).toEqual({ volume: 7n, id: '0123456789abcdef8000000000000000' })
  expect(windowsIdentity(first!)).not.toBe(windowsIdentity(second!))
})
