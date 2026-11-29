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

// The Windows calls windowsFileId makes. Tests replace them to inject
// failures on any platform.
export type FileIdCalls = {
  // A handle to the entry itself, or undefined when the open failed.
  open(namespaced: string): bigint | undefined
  // Whether the handle's FILE_ID_INFO now fills info.
  readId(handle: bigint, info: Buffer): boolean
  close(handle: bigint): void
  lastError(): number
  exists(namespaced: string): boolean
}

let kernelCalls: FileIdCalls | undefined

function bindCalls(): FileIdCalls {
  const kernel = bindKernel()

  return {
    open(namespaced) {
      const handle = kernel.CreateFileW(
        Buffer.from(namespaced + '\0', 'utf16le'),
        readAttributes,
        shareAll,
        null,
        openExisting,
        backupSemantics | openReparsePoint,
        null,
      )

      return handle === invalidHandle ? undefined : handle
    },
    readId: (handle, info) =>
      kernel.GetFileInformationByHandleEx(
        handle,
        fileIdInfo,
        info,
        fileIdInfoSize,
      ) !== 0,
    close: (handle) => void kernel.CloseHandle(handle),
    lastError: () => kernel.GetLastError(),
    exists: (namespaced) =>
      lstatSync(namespaced, { throwIfNoEntry: false }) !== undefined,
  }
}

// How many times Atlas opens an entry that lstat finds after an open failed.
const maxOpens = 5

// The failure to read an entry's file ID. reason holds the short cause,
// such as the Windows error code, so a caller with its own message can name
// it without the advice that this message gives.
export class WindowsFileIdError extends Error {
  constructor(
    path: string,
    readonly reason: string,
  ) {
    super(
      `Atlas cannot read the Windows file ID of ${portablePath(path)}: ${reason}. Atlas needs it to show which folders it created, so it stops here. Close any program that holds the entry, or move the project to an NTFS or ReFS drive, then run the command again.`,
    )
  }
}

function unreadable(path: string, why: string): Error {
  return new WindowsFileIdError(path, why)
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
// and the code only names the failure.
//
// Another command can remove the entry and create a new one at the path
// between the failed open and lstat, as commands that contend for a write
// lock do. So when lstat finds an entry after a failed open, Atlas opens it
// again, up to maxOpens times. It throws when every open fails while an
// entry is there, because Atlas must not take an entry it cannot identify
// for a missing one. An identity always comes from an open handle.
export function windowsFileId(
  path: string,
  calls: FileIdCalls = (kernelCalls ??= bindCalls()),
): WindowsFileId | undefined {
  // lstat reads the same namespaced path, so a name that ends with a dot or
  // a space names the same entry in both calls.
  const namespaced = win32.toNamespacedPath(win32.resolve(path))
  let code = 0

  for (let attempt = 0; attempt < maxOpens; attempt++) {
    const handle = calls.open(namespaced)

    if (handle !== undefined) return readFileId(path, handle, calls)

    code = calls.lastError()

    if (!calls.exists(namespaced)) return undefined
  }

  throw unreadable(path, `Windows reported error ${code}`)
}

function readFileId(
  path: string,
  handle: bigint,
  calls: FileIdCalls,
): WindowsFileId {
  try {
    const info = Buffer.alloc(fileIdInfoSize)

    if (!calls.readId(handle, info))
      throw unreadable(path, `Windows reported error ${calls.lastError()}`)

    const id = info.subarray(8)

    if (placeholder(id))
      throw unreadable(
        path,
        'the drive gives no file ID, as some network shares do',
      )

    return { volume: info.readBigUInt64LE(0), id: id.toString('hex') }
  } finally {
    calls.close(handle)
  }
}
