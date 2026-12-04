import { win32 } from 'node:path'
import { dlopen } from 'bun:ffi'
import { portablePath } from './paths.ts'

const addSubdirectory = 0x4 // FILE_ADD_SUBDIRECTORY
const shareAll = 0x7 // FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
const openExisting = 3
const backupSemantics = 0x02000000 // FILE_FLAG_BACKUP_SEMANTICS
const invalidHandle = -1n
const accessDenied = 5 // ERROR_ACCESS_DENIED
const writeProtect = 19 // ERROR_WRITE_PROTECT

type DirectoryAccessCalls = {
  open(path: Buffer): bigint
  close(handle: bigint): void
  lastError(): number
}

function bindKernel(): DirectoryAccessCalls {
  const kernel = dlopen('kernel32.dll', {
    CreateFileW: {
      args: ['ptr', 'u32', 'u32', 'ptr', 'u32', 'u32', 'ptr'],
      returns: 'i64',
    },
    CloseHandle: { args: ['i64'], returns: 'i32' },
    GetLastError: { args: [], returns: 'u32' },
  }).symbols

  return {
    open: (path) =>
      kernel.CreateFileW(
        path,
        addSubdirectory,
        shareAll,
        null,
        openExisting,
        backupSemantics,
        null,
      ),
    close: (handle) => void kernel.CloseHandle(handle),
    lastError: () => kernel.GetLastError(),
  }
}

let kernel: DirectoryAccessCalls | undefined

// The kernel checks the caller's access to the existing directory. A
// read-only attribute alone does not prevent creating a subdirectory.
export function canCreateWindowsSubdirectory(
  path: string,
  calls: DirectoryAccessCalls = (kernel ??= bindKernel()),
): boolean {
  const namespaced = win32.toNamespacedPath(win32.resolve(path))

  const handle = calls.open(Buffer.from(namespaced + '\0', 'utf16le'))

  if (handle === invalidHandle) {
    const code = calls.lastError()

    if (code === accessDenied || code === writeProtect) return false

    throw new Error(
      `Atlas cannot check write lock access at "${portablePath(path)}". Windows reported error ${code}.`,
    )
  }

  calls.close(handle)

  return true
}
