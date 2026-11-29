import { constants } from 'node:os'
import { dlopen, read, type Pointer } from 'bun:ffi'
import { portablePath } from './paths.ts'

type FileHandle =
  | { kind: 'found'; value: string }
  | { kind: 'missing' }
  | { kind: 'unsupported' }

// Use syscall on both glibc and musl. Both release architectures use the
// same file_handle layout and little-endian byte order.
const nameToHandleAt: Partial<Record<NodeJS.Architecture, number>> = {
  x64: 303,
  arm64: 264,
}

const atFdcwd = -100
const maxHandleBytes = 128
const headerBytes = 8

function loadLinuxCalls() {
  return dlopen('libc.so.6', {
    syscall: {
      args: ['i64', 'i32', 'ptr', 'ptr', 'ptr', 'i32'],
      returns: 'i64',
    },
    __errno_location: { args: [], returns: 'ptr' },
  }).symbols
}

type LinuxCalls = ReturnType<typeof loadLinuxCalls>

// The runtime may not load the C library. The handle is then unsupported and
// the caller keeps the stat identity, as native renames do.
function bindLinuxCalls(): LinuxCalls | 'unavailable' {
  try {
    return loadLinuxCalls()
  } catch {
    return 'unavailable'
  }
}

let calls: LinuxCalls | 'unavailable' | undefined

export function linuxFileHandle(path: string): FileHandle {
  const number = nameToHandleAt[process.arch]

  if (number === undefined) return { kind: 'unsupported' }

  calls ??= bindLinuxCalls()

  if (calls === 'unavailable') return { kind: 'unsupported' }

  const symbols = calls
  const handle = Buffer.alloc(headerBytes + maxHandleBytes)
  handle.writeUInt32LE(maxHandleBytes)
  const mountId = Buffer.alloc(4)
  const name = Buffer.from(path + '\0')

  // Zero flags identify the directory entry itself when it is a symlink.
  if (
    Number(symbols.syscall(number, atFdcwd, name, handle, mountId, 0)) === 0
  ) {
    const size = handle.readUInt32LE(0)
    const type = handle.readInt32LE(4)

    if (size > 0 && size <= maxHandleBytes)
      return {
        kind: 'found',
        value: `${type}:${handle.toString('hex', headerBytes, headerBytes + size)}`,
      }

    throw new Error(
      `Linux returned an invalid file handle for ${portablePath(path)}.`,
    )
  }

  const errno = read.i32(symbols.__errno_location() as Pointer)
  const { ENOENT, ENOSYS, EOPNOTSUPP, EPERM, EOVERFLOW } = constants.errno

  if (errno === ENOENT) return { kind: 'missing' }
  // Some filesystems lack exportable handles. Container filters can block
  // the syscall and return EPERM or ENOSYS.
  if (
    errno === EOPNOTSUPP ||
    errno === EPERM ||
    errno === ENOSYS ||
    (errno === EOVERFLOW && handle.readUInt32LE(0) === maxHandleBytes)
  )
    return { kind: 'unsupported' }

  throw new Error(
    `Atlas cannot read the Linux file handle for ${portablePath(path)} (errno ${errno}).`,
  )
}
