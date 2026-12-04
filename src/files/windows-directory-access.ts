import { win32 } from 'node:path'
import { dlopen } from 'bun:ffi'

const addSubdirectory = 0x4 // FILE_ADD_SUBDIRECTORY
const shareAll = 0x7 // FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
const openExisting = 3
const backupSemantics = 0x02000000 // FILE_FLAG_BACKUP_SEMANTICS
const invalidHandle = -1n

function bindKernel() {
  return dlopen('kernel32.dll', {
    CreateFileW: {
      args: ['ptr', 'u32', 'u32', 'ptr', 'u32', 'u32', 'ptr'],
      returns: 'i64',
    },
    CloseHandle: { args: ['i64'], returns: 'i32' },
  }).symbols
}

let kernel: ReturnType<typeof bindKernel> | undefined

// The kernel checks the caller's access to the existing directory. A
// read-only attribute alone does not prevent creating a subdirectory.
export function canCreateWindowsSubdirectory(path: string): boolean {
  kernel ??= bindKernel()
  const namespaced = win32.toNamespacedPath(win32.resolve(path))

  const handle = kernel.CreateFileW(
    Buffer.from(namespaced + '\0', 'utf16le'),
    addSubdirectory,
    shareAll,
    null,
    openExisting,
    backupSemantics,
    null,
  )

  if (handle === invalidHandle) return false

  kernel.CloseHandle(handle)

  return true
}
