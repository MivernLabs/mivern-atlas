import { lstatSync } from 'node:fs'
import { constants } from 'node:os'
import { win32 } from 'node:path'
import { dlopen, read, type Pointer } from 'bun:ffi'

// What a flagged rename did. "unsupported" means the platform or file system
// lacks the flag, so the caller must choose a safe fallback.
export type RenameOutcome =
  'renamed' | 'unsupported' | 'exists' | { error: string; code?: string }

export type NativeRenames = {
  // Absent where the platform has no atomic exchange, as on Windows.
  exchange?: (first: string, second: string) => RenameOutcome
  noReplace: (first: string, second: string) => RenameOutcome
}

// What a flagged rename call returned. A failed call carries the errno that
// a second FFI call read after it.
export type RenameStatus = 'renamed' | { errno: number }

type FlaggedRename = (
  first: Buffer,
  second: Buffer,
  flag: number,
) => RenameStatus

const cString = (path: string) => Buffer.from(path + '\0')

export function posixOutcome(status: RenameStatus): RenameOutcome {
  if (status === 'renamed') return 'renamed'

  const { errno } = status

  // A failed call that left errno at 0 gives no reason, and the rename did
  // not happen.
  if (errno === 0)
    return { error: 'The rename failed and the system gave no error code.' }

  const { ENOSYS, EINVAL, ENOTSUP, EOPNOTSUPP, EEXIST, ENOTEMPTY } =
    constants.errno

  if ([ENOSYS, EINVAL, ENOTSUP, EOPNOTSUPP].includes(errno))
    return 'unsupported'
  if (errno === EEXIST || errno === ENOTEMPTY) return 'exists'

  const code =
    Object.entries(constants.errno).find(
      ([, number]) => number === errno,
    )?.[0] ?? `ERRNO_${errno}`

  return { error: `The system reported errno ${errno}.`, code }
}

function posixRenames(
  rename: FlaggedRename,
  flags: { exchange: number; noReplace: number },
): NativeRenames {
  const call = (first: string, second: string, flag: number) =>
    posixOutcome(rename(cString(first), cString(second), flag))

  return {
    exchange: (first, second) => call(first, second, flags.exchange),
    noReplace: (first, second) => call(first, second, flags.noReplace),
  }
}

function darwinRenames(): NativeRenames {
  const { symbols } = dlopen('/usr/lib/libSystem.B.dylib', {
    renamex_np: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' },
    __error: { args: [], returns: 'ptr' },
  })

  const rename: FlaggedRename = (first, second, flag) =>
    symbols.renamex_np(first, second, flag) === 0
      ? 'renamed'
      : { errno: read.i32(symbols.__error() as Pointer) }

  return posixRenames(rename, { exchange: 2, noReplace: 4 }) // RENAME_SWAP, RENAME_EXCL
}

const atFdcwd = -100

// renameat2 syscall numbers. musl releases before 1.2.5 have no renameat2
// wrapper, so Atlas calls the kernel through syscall() there.
const renameat2Syscall: Partial<Record<NodeJS.Architecture, number>> = {
  x64: 316,
  arm64: 276,
}

// glibc and musl both answer to libc.so.6, because the musl loader maps that
// name to itself. Alpine has no file with that name.
const linuxLibrary = 'libc.so.6'

function wrapperRename(): FlaggedRename {
  const { symbols } = dlopen(linuxLibrary, {
    renameat2: {
      args: ['i32', 'ptr', 'i32', 'ptr', 'u32'],
      returns: 'i32',
    },
    __errno_location: { args: [], returns: 'ptr' },
  })

  return (first, second, flag) =>
    symbols.renameat2(atFdcwd, first, atFdcwd, second, flag) === 0
      ? 'renamed'
      : { errno: read.i32(symbols.__errno_location() as Pointer) }
}

function syscallRename(number: number): FlaggedRename {
  const { symbols } = dlopen(linuxLibrary, {
    syscall: {
      args: ['i64', 'i32', 'ptr', 'i32', 'ptr', 'u32'],
      returns: 'i64',
    },
    __errno_location: { args: [], returns: 'ptr' },
  })

  return (first, second, flag) =>
    Number(symbols.syscall(number, atFdcwd, first, atFdcwd, second, flag)) === 0
      ? 'renamed'
      : { errno: read.i32(symbols.__errno_location() as Pointer) }
}

const linuxFlags = { exchange: 2, noReplace: 1 } // RENAME_EXCHANGE, RENAME_NOREPLACE

// The renameat2 path that musl without a wrapper takes. glibc also exports
// syscall(), so tests bind it directly on any Linux. Undefined on an
// architecture without a known syscall number.
export function syscallRenames(): NativeRenames | undefined {
  const number = renameat2Syscall[process.arch]

  return number === undefined
    ? undefined
    : posixRenames(syscallRename(number), linuxFlags)
}

function linuxRenames(): NativeRenames {
  try {
    return posixRenames(wrapperRename(), linuxFlags)
  } catch (error) {
    const renames = syscallRenames()

    if (renames === undefined) throw error

    return renames
  }
}

const windowsErrors = {
  accessDenied: 5,
  sharingViolation: 32,
  fileExists: 80,
  alreadyExists: 183,
}

export function windowsRenameError(code: number): string {
  if (code === windowsErrors.accessDenied)
    return 'Windows denied access (error 5). A program such as an editor or antivirus may hold a file in the folder. Close it and run the command again.'
  if (code === windowsErrors.sharingViolation)
    return 'The folder is in use by another program (Windows error 32). Close it and run the command again.'

  return `Windows reported error ${code}.`
}

// MoveFileExW without MOVEFILE_REPLACE_EXISTING refuses an existing
// destination. Windows has no atomic exchange, so publication uses the
// journaled two-step swap there.
function windowsRenames(): NativeRenames {
  const { symbols } = dlopen('kernel32.dll', {
    MoveFileExW: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' },
    GetLastError: { args: [], returns: 'u32' },
  })

  const wide = (path: string) =>
    Buffer.from(win32.toNamespacedPath(win32.resolve(path)) + '\0', 'utf16le')

  return {
    noReplace(first, second) {
      if (symbols.MoveFileExW(wide(first), wide(second), 0) !== 0)
        return 'renamed'

      const code = symbols.GetLastError()

      // Windows may report a folder that already exists as access denied.
      const exists =
        code === windowsErrors.fileExists ||
        code === windowsErrors.alreadyExists ||
        (code === windowsErrors.accessDenied &&
          lstatSync(second, { throwIfNoEntry: false }) !== undefined)

      return exists
        ? 'exists'
        : { error: windowsRenameError(code), code: `WIN32_${code}` }
    },
  }
}

// The platform's flagged rename calls, or undefined when the runtime or C
// library does not expose them.
export function bindNativeRenames(): NativeRenames | undefined {
  try {
    if (process.platform === 'darwin') return darwinRenames()
    if (process.platform === 'linux') return linuxRenames()
    if (process.platform === 'win32') return windowsRenames()
  } catch {
    // The runtime may not load the platform library.
  }

  return undefined
}
