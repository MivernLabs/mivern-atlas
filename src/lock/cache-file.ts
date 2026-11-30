import { createHash } from 'node:crypto'
import {
  type Stats,
  lstatSync,
  openSync,
  constants,
  fstatSync,
  readFileSync,
  closeSync,
} from 'node:fs'
import { portablePath, WindowsFileIdError } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { record } from '../json/index.ts'

// One file of the verified content cache: <directory>/<sha256>.md holding
// LF-normalized pack Markdown. Content is only ever read as text and
// compared by digest; it is never executed.
// What tells one cache file from another while it exists: the device, the
// inode and the birth time on POSIX, plus the file handle on Linux ext
// filesystems when the kernel gives one, and the volume and the 128-bit file
// ID on Windows, where the 64-bit index that stat reports is not unique on
// ReFS. It throws when Windows gives no file ID. Tests replace it to inject
// a failure.
export type Identify = (path: string) => string | undefined

const windows = process.platform === 'win32'

export function errorCode(error: unknown) {
  return record(error) && typeof error.code === 'string'
    ? error.code
    : undefined
}

/** The digest Atlas pins: SHA-256 of pack Markdown with LF line endings and surrounding whitespace removed. */
export function guidanceDigest(markdown: string): string {
  return createHash('sha256')
    .update(markdown.replaceAll('\r\n', '\n').trim())
    .digest('hex')
}

export function entry(path: string): Stats | undefined {
  try {
    return lstatSync(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined

    throw error
  }
}

type CacheReadOptions = {
  limit: number
  identify: Identify
  kind?: 'pack' | 'catalog'
}

// A cache file whose bytes matched its digest, with the identity of the
// entry that Atlas read them from.
export type VerifiedFile = { readonly text: string; readonly identity: string }

/** Reads and verifies one cache file. Returns undefined only when it is absent; anything unexpected throws and is left untouched. */
export function readVerified(
  path: string,
  digest: string,
  options: CacheReadOptions,
): VerifiedFile | undefined {
  return readCacheFile(path, options, (text, unexpected, identity) => {
    if (guidanceDigest(text) !== digest) {
      throw new Error(
        `${unexpected}: its contents do not match sha256 ${digest}. Keep it if it holds edits, move it aside, then rerun your command to fetch the pack again.`,
      )
    }

    return { text: text.replaceAll('\r\n', '\n').trim(), identity }
  })
}

export function readCacheFile<T>(
  path: string,
  { limit, identify, kind = 'pack' }: CacheReadOptions,
  decode: (text: string, subject: string, identity: string) => T,
): T | undefined {
  const stats = entry(path)

  if (!stats) return undefined

  const unexpected = `The cached file ${portablePath(path)} is not what its digest promises`

  const changed = () =>
    new Error(`${unexpected}: it changed while being read. Rerun your command.`)

  if (!stats.isFile())
    throw new Error(
      `${unexpected}: it is a symbolic link or not a regular file. Move it aside, then rerun your command to fetch the ${kind} again.`,
    )

  // The inode check ties the descriptor to the entry that lstat found. On
  // ReFS that 64-bit index can match a different file, so Windows also needs
  // the full file ID. Atlas reads the identity through the path, not through
  // the descriptor, so it reads it before it opens the file and again after
  // the descriptor checks. The same identity on both sides of the open shows
  // that the descriptor holds that file, unless the path changes several
  // times while Atlas reads it, which the safety contract leaves out of
  // scope. So the identity Atlas returns belongs to the bytes that the
  // digest check proves.
  const before = cacheIdentity(path, identify)

  let fd: number

  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    if (errorCode(error) === 'ELOOP')
      throw new Error(
        `${unexpected}: it is a symbolic link. Move it aside, then rerun your command.`,
      )

    throw error
  }

  try {
    const opened = fstatSync(fd)

    if (
      !opened.isFile() ||
      opened.dev !== stats.dev ||
      opened.ino !== stats.ino
    )
      throw changed()

    if (before === undefined || cacheIdentity(path, identify) !== before)
      throw changed()

    if (opened.size > limit)
      throw new Error(
        `${unexpected}: it is larger than ${limit} bytes. Move it aside and rerun your command.`,
      )

    let bytes: Buffer

    try {
      bytes = readFileSync(fd)
    } catch (error) {
      // A read failure, such as EIO, keeps its code and names the file,
      // because a read through a descriptor names no path.
      throw Object.assign(
        new Error(
          `Atlas cannot read the cached file ${portablePath(path)}. ${errorMessage(error)}`,
          { cause: error },
        ),
        { code: errorCode(error) },
      )
    }

    let text: string

    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        bytes,
      )
    } catch {
      throw new Error(
        `${unexpected}: it is not valid UTF-8. Move it aside, then rerun your command to fetch the ${kind} again.`,
      )
    }

    return decode(text, unexpected, before)
  } finally {
    closeSync(fd)
  }
}

// The identity of a cache file, or undefined when it is gone. Atlas cannot
// show that a file stayed the same without its identity, so it stops when
// Windows gives no file ID.
function cacheIdentity(path: string, identify: Identify): string | undefined {
  if (!windows) return identify(path)

  try {
    return identify(path)
  } catch (error) {
    // The CLI prints the cause only in debug mode, so the message carries
    // the short reason, such as a Windows error code.
    const reason = (
      error instanceof WindowsFileIdError ? error.reason : errorMessage(error)
    ).replace(/\.$/, '')

    throw new Error(
      `Atlas cannot read the Windows file ID of the cached file ${portablePath(path)}, so it cannot check that the file stayed the same. Atlas stopped without using or deleting the file. Close any program that holds the file, or move the project to an NTFS or ReFS drive. Then rerun the command. ${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`,
      { cause: error },
    )
  }
}
