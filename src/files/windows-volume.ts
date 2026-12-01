import { readdirSync, realpathSync } from 'node:fs'
import { win32 } from 'node:path'
import { dlopen } from 'bun:ffi'
import { portablePath } from './paths.ts'
import { UnsafeDestination } from './writes.ts'

// The Windows calls that read where a path really lives: the native real
// path, the root of the volume that holds a path, and the target of a mount
// point, which is a junction to a volume or to a folder. The JavaScript
// realpath follows none of subst drives, mapped drives, mount points or
// junctions to volume GUID paths the way Windows does.
export type WindowsVolumeCalls = {
  // The native real path, or undefined when the entry is missing or a link
  // along it loops.
  realPath(path: string): string | undefined
  // The root of the volume that holds an existing path, such as "C:\" or the
  // folder a volume is mounted at.
  volumePath(path: string): string
  // The substitute name of a mount point, such as "\??\Volume{...}\x", or
  // undefined when the entry is missing or is no mount point.
  mountPoint(path: string): string | undefined
}

const deniedCodes = new Set(['EACCES', 'EPERM', 'ERROR_ACCESS_DENIED'])

function nextStep(code: string): string {
  if (deniedCodes.has(code))
    return 'Give Atlas access to every folder along that path, then rerun.'

  if (code === 'ADAPTER_UNAVAILABLE')
    return 'Atlas could not load the Windows file calls it needs. Rerun the command, and report the error if it repeats.'

  return 'Check each link, junction and mount point along that path, then rerun.'
}

// A Windows path Atlas could not read. It stops the write and names the path,
// so a failed call never counts as a path that needs no protection.
export class WindowsPathError extends UnsafeDestination {
  constructor(
    readonly path: string,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(
      `Atlas cannot resolve ${portablePath(path)} on Windows (${code}). ${nextStep(code)}`,
      options,
    )
  }
}

const readAttributes = 0x80 // FILE_READ_ATTRIBUTES
const shareAll = 0x7 // FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
const openExisting = 3
const backupSemantics = 0x02000000 // FILE_FLAG_BACKUP_SEMANTICS
const openReparsePoint = 0x00200000 // FILE_FLAG_OPEN_REPARSE_POINT
const reparsePointAttribute = 0x400 // FILE_ATTRIBUTE_REPARSE_POINT
const invalidAttributes = 0xffffffff // INVALID_FILE_ATTRIBUTES
const getReparsePoint = 0x000900a8 // FSCTL_GET_REPARSE_POINT
const mountPointTag = 0xa0000003 // IO_REPARSE_TAG_MOUNT_POINT
const reparseBufferSize = 16 * 1024 // MAXIMUM_REPARSE_DATA_BUFFER_SIZE
const volumePathSize = 32 * 1024
const invalidHandle = -1n

const errorNames: Record<number, string> = {
  5: 'ERROR_ACCESS_DENIED',
  21: 'ERROR_NOT_READY',
  32: 'ERROR_SHARING_VIOLATION',
  53: 'ERROR_BAD_NETPATH',
  67: 'ERROR_BAD_NET_NAME',
  123: 'ERROR_INVALID_NAME',
  1920: 'ERROR_CANT_ACCESS_FILE',
  1921: 'ERROR_CANT_RESOLVE_FILENAME',
  4390: 'ERROR_NOT_A_REPARSE_POINT',
}

function bindKernel() {
  return dlopen('kernel32.dll', {
    CreateFileW: {
      args: ['ptr', 'u32', 'u32', 'ptr', 'u32', 'u32', 'ptr'],
      returns: 'i64',
    },
    DeviceIoControl: {
      args: ['i64', 'u32', 'ptr', 'u32', 'ptr', 'u32', 'ptr', 'ptr'],
      returns: 'i32',
    },
    GetFileAttributesW: { args: ['ptr'], returns: 'u32' },
    GetLogicalDrives: { args: [], returns: 'u32' },
    GetVolumePathNameW: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' },
    CloseHandle: { args: ['i64'], returns: 'i32' },
    GetLastError: { args: [], returns: 'u32' },
  }).symbols
}

let calls: WindowsVolumeCalls | undefined

// The calls for this system, bound on first use. Only Windows loads
// kernel32, and a platform without it never reaches this function. A failed
// bind stops the write for the path it was asked about.
export function windowsVolumeCalls(path: string): WindowsVolumeCalls {
  try {
    calls ??= bindCalls()
  } catch (error) {
    throw new WindowsPathError(path, 'ADAPTER_UNAVAILABLE', { cause: error })
  }

  return calls
}

function bindCalls(): WindowsVolumeCalls {
  const kernel = bindKernel()

  const namespaced = (path: string) =>
    Buffer.from(win32.toNamespacedPath(path) + '\0', 'utf16le')

  // JavaScript runs between a failed call and GetLastError, which can change
  // the code, so the code only names the failure. A listing and the file's
  // attributes decide what happened.
  const failure = (path: string) => {
    const error = kernel.GetLastError()

    return new WindowsPathError(path, errorNames[error] ?? `ERROR_${error}`)
  }

  return {
    realPath(path) {
      try {
        return realpathSync.native(path)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code

        // A link that leads back to itself has no real path either, and the
        // set keeps such a link as it is.
        if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP')
          return undefined

        throw new WindowsPathError(path, code ?? 'unknown', { cause: error })
      }
    },

    volumePath(path) {
      const out = Buffer.alloc(volumePathSize * 2)

      if (
        kernel.GetVolumePathNameW(namespaced(path), out, volumePathSize) === 0
      )
        throw failure(path)

      return withoutNamespace(out.toString('utf16le').replace(/\0.*$/s, ''))
    },

    mountPoint(path) {
      // A drive letter that no longer exists, such as a removed subst or an
      // unplugged drive, is missing, as a broken link is. A letter that
      // exists but cannot be read, such as a disconnected mapped drive,
      // stops the write.
      if (driveRoot(path) && !driveExists(kernel.GetLogicalDrives(), path))
        return undefined

      const attributes = kernel.GetFileAttributesW(namespaced(path))

      // The attributes call resolves 8.3 names and case as Windows opens the
      // entry. Only when it fails does the listing decide: an entry that is
      // not listed is missing, and a listed one cannot be read.
      if (attributes === invalidAttributes) {
        const error = kernel.GetLastError()

        if (!listed(path)) return undefined

        throw new WindowsPathError(path, errorNames[error] ?? `ERROR_${error}`)
      }

      if ((attributes & reparsePointAttribute) === 0) return undefined

      const handle = kernel.CreateFileW(
        namespaced(path),
        readAttributes,
        shareAll,
        null,
        openExisting,
        backupSemantics | openReparsePoint,
        null,
      )

      if (handle === invalidHandle) throw failure(path)

      try {
        const data = Buffer.alloc(reparseBufferSize)
        const returned = new Uint32Array(1)

        const read = kernel.DeviceIoControl(
          handle,
          getReparsePoint,
          null,
          0,
          data,
          reparseBufferSize,
          returned,
          null,
        )

        if (read === 0) throw failure(path)
        if (!isMountPoint(data)) return undefined

        const target = mountPointTarget(data, returned[0]!)

        if (target === undefined)
          throw new WindowsPathError(path, 'ERROR_INVALID_REPARSE_DATA')

        return target
      } finally {
        kernel.CloseHandle(handle)
      }
    },
  }
}

// Whether path is the root of a drive letter, such as "D:\".
export function driveRoot(path: string): boolean {
  return /^[a-z]:[\\/]?$/i.test(path)
}

// Whether the mask that GetLogicalDrives returns holds the letter of a drive
// root. Bit 0 stands for A.
export function driveExists(mask: number, root: string): boolean {
  const index = root.toUpperCase().charCodeAt(0) - 65

  return ((mask >>> index) & 1) === 1
}

// Whether the folder that holds path lists an entry of that name, for an
// entry whose attributes Windows would not give. A parent that is missing or
// loops lists nothing. Windows names match without regard to case.
function listed(path: string): boolean {
  const parent = win32.dirname(path)

  if (parent === path) return true

  let names: string[]

  try {
    names = readdirSync(parent)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code

    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP')
      return false

    throw new WindowsPathError(path, code ?? 'unknown', { cause: error })
  }

  const name = win32.basename(path).toLowerCase()

  return names.some((entry) => entry.toLowerCase() === name)
}

function isMountPoint(data: Buffer): boolean {
  return data.readUInt32LE(0) === mountPointTag
}

// The substitute name in a REPARSE_DATA_BUFFER of a mount point that holds
// size bytes. It is undefined for another reparse tag, such as a symbolic
// link, which the JavaScript calls already read, and for data that runs past
// size.
export function mountPointTarget(
  data: Buffer,
  size = data.length,
): string | undefined {
  if (size < 16 || !isMountPoint(data)) return undefined

  const start = 16 + data.readUInt16LE(8)
  const end = start + data.readUInt16LE(10)

  return end <= size ? data.toString('utf16le', start, end) : undefined
}

function withoutNamespace(path: string): string {
  if (/^\\\\\?\\UNC\\/i.test(path)) return `\\\\${path.slice(8)}`

  return path.replace(/^\\\\\?\\(?=[a-z]:)/i, '')
}

// The root where Windows mounts the volume of this GUID name, such as "C:\",
// or undefined when no drive or folder mounts it.
export function mountedVolume(
  name: string,
  { realPath }: Pick<WindowsVolumeCalls, 'realPath'>,
): string | undefined {
  const mounted = realPath(`\\\\?\\${name}\\`)

  return mounted === undefined ? undefined : mountRoot(mounted)
}

// A mount the rest of Atlas can spell: a drive path or a UNC path. A volume
// without a drive or folder, such as a recovery partition, has none.
export function mountRoot(path: string): string | undefined {
  return /^(?:[a-z]:\\|\\\\[^\\?.])/i.test(path) ? path : undefined
}

// The volume GUID name and the path below it in a target such as
// "\??\Volume{...}\x" or "\\?\Volume{...}\x".
export function volumeGuidTarget(
  text: string,
): { name: string; rest: string } | undefined {
  const named = /^\\(?:\\\?|\?\?)\\(volume\{[0-9a-f-]+\})(?:[\\/](.*))?$/i.exec(
    text,
  )

  return named ? { name: named[1]!, rest: named[2] ?? '' } : undefined
}
