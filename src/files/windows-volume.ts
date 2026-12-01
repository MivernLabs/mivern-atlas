import { realpathSync } from 'node:fs'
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

// A Windows path Atlas could not read. It stops the write and names the path,
// so a failed call never counts as a path that needs no protection.
export class WindowsPathError extends UnsafeDestination {
  constructor(
    readonly path: string,
    readonly code: string,
  ) {
    super(
      `Atlas cannot resolve ${portablePath(path)} on Windows (${code}). Check each link, junction and mount point along that path, then rerun.`,
    )
  }
}

const readAttributes = 0x80 // FILE_READ_ATTRIBUTES
const shareAll = 0x7 // FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
const openExisting = 3
const backupSemantics = 0x02000000 // FILE_FLAG_BACKUP_SEMANTICS
const openReparsePoint = 0x00200000 // FILE_FLAG_OPEN_REPARSE_POINT
const getReparsePoint = 0x000900a8 // FSCTL_GET_REPARSE_POINT
const mountPointTag = 0xa0000003 // IO_REPARSE_TAG_MOUNT_POINT
const reparseBufferSize = 16 * 1024 // MAXIMUM_REPARSE_DATA_BUFFER_SIZE
const volumePathSize = 32 * 1024
const invalidHandle = -1n

// Errors that mean the entry is missing or holds no mount point. FAT reports
// an invalid function or no support for reparse points.
const missingErrors = new Set([2, 3]) // FILE_NOT_FOUND, PATH_NOT_FOUND
const noMountErrors = new Set([1, 50, 4390]) // INVALID_FUNCTION, NOT_SUPPORTED, NOT_A_REPARSE_POINT

const errorNames: Record<number, string> = {
  5: 'ERROR_ACCESS_DENIED',
  21: 'ERROR_NOT_READY',
  32: 'ERROR_SHARING_VIOLATION',
  53: 'ERROR_BAD_NETPATH',
  67: 'ERROR_BAD_NET_NAME',
  123: 'ERROR_INVALID_NAME',
  1920: 'ERROR_CANT_ACCESS_FILE',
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
    GetVolumePathNameW: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' },
    CloseHandle: { args: ['i64'], returns: 'i32' },
    GetLastError: { args: [], returns: 'u32' },
  }).symbols
}

let calls: WindowsVolumeCalls | undefined

// The calls for this system, bound on first use. Only Windows loads
// kernel32, and a platform without it never reaches this function.
export function windowsVolumeCalls(): WindowsVolumeCalls {
  calls ??= bindCalls()

  return calls
}

function bindCalls(): WindowsVolumeCalls {
  const kernel = bindKernel()
  const wide = (path: string) => Buffer.from(path + '\0', 'utf16le')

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

        throw new WindowsPathError(path, code ?? 'unknown')
      }
    },

    volumePath(path) {
      const out = Buffer.alloc(volumePathSize * 2)

      if (
        kernel.GetVolumePathNameW(
          wide(win32.toNamespacedPath(path)),
          out,
          volumePathSize,
        ) === 0
      )
        throw failure(path)

      return withoutNamespace(out.toString('utf16le').replace(/\0.*$/s, ''))
    },

    mountPoint(path) {
      const handle = kernel.CreateFileW(
        wide(win32.toNamespacedPath(path)),
        readAttributes,
        shareAll,
        null,
        openExisting,
        backupSemantics | openReparsePoint,
        null,
      )

      if (handle === invalidHandle) {
        const error = kernel.GetLastError()

        if (missingErrors.has(error)) return undefined

        throw new WindowsPathError(path, errorNames[error] ?? `ERROR_${error}`)
      }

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

        if (read === 0) {
          const error = kernel.GetLastError()

          if (noMountErrors.has(error)) return undefined

          throw new WindowsPathError(
            path,
            errorNames[error] ?? `ERROR_${error}`,
          )
        }

        return mountPointTarget(data)
      } finally {
        kernel.CloseHandle(handle)
      }
    },
  }
}

// The substitute name in a REPARSE_DATA_BUFFER of a mount point, or
// undefined for any other reparse tag, such as a symbolic link, which the
// JavaScript calls already read.
export function mountPointTarget(data: Buffer): string | undefined {
  if (data.readUInt32LE(0) !== mountPointTag) return undefined

  const offset = data.readUInt16LE(8)
  const length = data.readUInt16LE(10)
  const start = 16 + offset

  return data.toString('utf16le', start, start + length)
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
