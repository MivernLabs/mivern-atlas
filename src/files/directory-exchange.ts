import { renameSync } from 'node:fs'
import { constants } from 'node:os'
import { dlopen, read, type Pointer } from 'bun:ffi'

type NativeRename = (first: Buffer, second: Buffer, flag: number) => number
let nativeRename: NativeRename | null | undefined

function bindRename(): NativeRename | null {
  try {
    if (process.platform === 'darwin') {
      const { symbols } = dlopen('/usr/lib/libSystem.B.dylib', {
        renamex_np: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' },
        __error: { args: [], returns: 'ptr' },
      })

      return (first, second, flag) =>
        symbols.renamex_np(first, second, flag) === 0
          ? 0
          : read.i32(symbols.__error() as Pointer)
    }

    if (process.platform === 'linux') {
      const { symbols } = dlopen('libc.so.6', {
        renameat2: {
          args: ['i32', 'ptr', 'i32', 'ptr', 'u32'],
          returns: 'i32',
        },
        __errno_location: { args: [], returns: 'ptr' },
      })

      const atFdcwd = -100

      return (first, second, flag) =>
        symbols.renameat2(atFdcwd, first, atFdcwd, second, flag) === 0
          ? 0
          : read.i32(symbols.__errno_location() as Pointer)
    }
  } catch {
    // The runtime or C library may not expose the platform’s flagged rename API.
  }

  return null
}

function flaggedRename(
  first: string,
  second: string,
  flag: number,
  operation: string,
) {
  if (nativeRename === undefined) nativeRename = bindRename()
  if (!nativeRename) return false

  const errno = nativeRename(
    Buffer.from(first + '\0'),
    Buffer.from(second + '\0'),
    flag,
  )

  if (errno === 0) return true

  const { ENOSYS, EINVAL, ENOTSUP, EOPNOTSUPP, EEXIST, ENOTEMPTY } =
    constants.errno

  if ([ENOSYS, EINVAL, ENOTSUP, EOPNOTSUPP].includes(errno)) return false
  if (errno === EEXIST || errno === ENOTEMPTY)
    throw new Error(
      `Skill destination ${second} already exists. Kept the existing destination.`,
    )

  throw new Error(
    `Cannot ${operation} skill directories ${first} and ${second} (errno ${errno}).`,
  )
}

export function exchangeDirectories(first: string, second: string): boolean {
  return flaggedRename(
    first,
    second,
    2 /* RENAME_SWAP / RENAME_EXCHANGE */,
    'exchange',
  )
}

export function renameDirectoryNoReplace(first: string, second: string): void {
  const flag =
    process.platform === 'darwin'
      ? 4 /* RENAME_EXCL */
      : 1 /* RENAME_NOREPLACE */

  if (!flaggedRename(first, second, flag, 'rename')) renameSync(first, second)
}
