import { lstatSync } from 'node:fs'
import { win32 } from 'node:path'
import { dlopen } from 'bun:ffi'
import { portablePath } from './paths.ts'

// The volume serial number and the 128-bit file ID that Windows gives an
// entry in FILE_ID_INFO. NTFS and ReFS both fill it. The 64-bit index that
// stat reports as ino is not unique on ReFS, which reports -1 for an ID that
// does not fit, so Atlas reads the full ID.
export type WindowsFileId = { volume: bigint; id: string }

const readAttributes = 0x80 // FILE_READ_ATTRIBUTES
const shareAll = 0x7 // FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
const openExisting = 3
const backupSemantics = 0x02000000 // FILE_FLAG_BACKUP_SEMANTICS
const openReparsePoint = 0x00200000 // FILE_FLAG_OPEN_REPARSE_POINT
const fileIdInfo = 18 // FILE_INFO_BY_HANDLE_CLASS FileIdInfo
const fileIdInfoSize = 24
const invalidHandle = -1n

function bindKernel() {
  return dlopen('kernel32.dll', {
    CreateFileW: {
      args: ['ptr', 'u32', 'u32', 'ptr', 'u32', 'u32', 'ptr'],
      returns: 'i64',
    },
    GetFileInformationByHandleEx: {
      args: ['i64', 'i32', 'ptr', 'u32'],
      returns: 'i32',
    },
    CloseHandle: { args: ['i64'], returns: 'i32' },
    GetLastError: { args: [], returns: 'u32' },
  }).symbols
}

let kernel: ReturnType<typeof bindKernel> | undefined

function unreadable(path: string, why: string): Error {
  return new Error(
    `Atlas cannot read the Windows file ID of ${portablePath(path)}: ${why}. Atlas needs it to show which folders it created, so it stops here. Close any program that holds the entry, or move the project to an NTFS or ReFS drive, then run the command again.`,
  )
}

// Some network shares report a file ID of all zeros, and the ID of all ones
// means none, so neither tells entries apart.
function placeholder(id: Buffer): boolean {
  return id.every((byte) => byte === 0) || id.every((byte) => byte === 0xff)
}

// The file ID of the entry at path, or undefined when nothing is there. The
// handle opens the entry itself, not the target of a link at the path, as
// lstat does, and backup semantics let it open a folder. The handle asks
// only for attributes and shares every access, so it never blocks another
// program. JavaScript runs between the failed call and GetLastError, which
// can change the error code, so lstat decides whether the entry is missing,
// and the code only names the failure. Any other failure throws, because
// Atlas must not take an entry it cannot identify for a missing one.
export function windowsFileId(path: string): WindowsFileId | undefined {
  kernel ??= bindKernel()

  // lstat reads the same namespaced path, so a name that ends with a dot or
  // a space names the same entry in both calls.
  const namespaced = win32.toNamespacedPath(win32.resolve(path))
  const wide = Buffer.from(namespaced + '\0', 'utf16le')

  const handle = kernel.CreateFileW(
    wide,
    readAttributes,
    shareAll,
    null,
    openExisting,
    backupSemantics | openReparsePoint,
    null,
  )

  if (handle === invalidHandle) {
    const code = kernel.GetLastError()

    if (!lstatSync(namespaced, { throwIfNoEntry: false })) return undefined

    throw unreadable(path, `Windows reported error ${code}`)
  }

  try {
    const info = Buffer.alloc(fileIdInfoSize)

    if (
      kernel.GetFileInformationByHandleEx(
        handle,
        fileIdInfo,
        info,
        fileIdInfoSize,
      ) === 0
    )
      throw unreadable(path, `Windows reported error ${kernel.GetLastError()}`)

    const id = info.subarray(8)

    if (placeholder(id))
      throw unreadable(
        path,
        'the drive gives no file ID, as some network shares do',
      )

    return { volume: info.readBigUInt64LE(0), id: id.toString('hex') }
  } finally {
    kernel.CloseHandle(handle)
  }
}
