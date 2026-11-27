import { createHash, randomBytes } from 'node:crypto'
import {
  type Stats,
  lstatSync,
  openSync,
  constants,
  fstatSync,
  readFileSync,
  closeSync,
  unlinkSync,
  mkdirSync,
  writeFileSync,
  fsyncSync,
  linkSync,
  renameSync,
} from 'node:fs'
import { join } from 'node:path'
import { portablePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { type LockedPack, digestPattern } from './lockfile.ts'

const maxCacheBytes = 8 * 1024 * 1024

function errorCode(error: unknown) {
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

// Verified content cache: <directory>/<sha256>.md holding LF-normalized pack Markdown.
// Content is only ever read as text and compared by digest; it is never executed.
function entry(path: string): Stats | undefined {
  try {
    return lstatSync(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined

    throw error
  }
}

function validDigest(pin: LockedPack) {
  const digest = (pin as { sha256?: unknown } | null)?.sha256

  if (typeof digest !== 'string' || !digestPattern.test(digest)) {
    throw new Error(
      'Cannot use the Atlas cache: the pinned sha256 must be 64 lowercase hexadecimal characters.',
    )
  }

  return digest
}

function cachePath(directory: string, digest: string) {
  return join(directory, `${digest}.md`)
}

/** Returns the directory's stats, undefined when absent. A symbolic link or non-directory is refused, not followed. */
function cacheDirectory(directory: string) {
  const stats = entry(directory)

  if (stats && !stats.isDirectory()) {
    throw new Error(
      `The Atlas cache at ${portablePath(directory)} must be a real directory, not a symbolic link or file. Move it aside and rerun your command.`,
    )
  }

  return stats
}

/** Reads and verifies one cache file. Returns undefined only when it is absent; anything unexpected throws and is left untouched. */
function readVerified(
  path: string,
  digest: string,
  limit: number,
): string | undefined {
  const stats = entry(path)

  if (!stats) return undefined

  const unexpected = `The cached file ${portablePath(path)} is not what its digest promises`

  if (!stats.isFile())
    throw new Error(
      `${unexpected}: it is a symbolic link or not a regular file. Move it aside, then rerun your command to fetch the pack again.`,
    )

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
    ) {
      throw new Error(
        `${unexpected}: it changed while being read. Rerun your command.`,
      )
    }

    if (opened.size > limit)
      throw new Error(
        `${unexpected}: it is larger than ${limit} bytes. Move it aside and rerun your command.`,
      )

    let text: string

    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        readFileSync(fd),
      )
    } catch {
      throw new Error(
        `${unexpected}: it is not valid UTF-8. Move it aside, then rerun your command to fetch the pack again.`,
      )
    }

    if (guidanceDigest(text) !== digest) {
      throw new Error(
        `${unexpected}: its contents do not match sha256 ${digest}. Keep it if it holds edits, move it aside, then rerun your command to fetch the pack again.`,
      )
    }

    return text.replaceAll('\r\n', '\n').trim()
  } finally {
    closeSync(fd)
  }
}

/** Returns verified Markdown for the pin, or undefined when it is not cached. Throws on corrupt, edited or unsafe entries. */
export function readCachedPack(
  directory: string,
  pin: LockedPack,
  limit = maxCacheBytes,
): string | undefined {
  const digest = validDigest(pin)

  if (!cacheDirectory(directory)) return undefined

  return readVerified(cachePath(directory, digest), digest, limit)
}

export function planCachedPackRemoval(directory: string, pin: LockedPack) {
  if (readCachedPack(directory, pin) === undefined) return

  const path = cachePath(directory, pin.sha256)
  const original = entry(path)

  return () => {
    if (readCachedPack(directory, pin) === undefined) return

    const current = entry(path)

    if (
      !original ||
      !current ||
      current.dev !== original.dev ||
      current.ino !== original.ino ||
      current.birthtimeMs !== original.birthtimeMs
    ) {
      throw new Error(
        `The cached pack at ${portablePath(path)} changed during removal. Rerun the command.`,
      )
    }

    unlinkSync(path)
  }
}

/**
 * Stores Markdown under its digest. Refuses content that does not match the pin, never replaces an existing
 * entry (a matching one is kept; any other is reported and preserved), and publishes atomically via a hard link
 * so concurrent commands cannot expose partial content or overwrite each other.
 */
export function writeCachedPack(
  directory: string,
  pin: LockedPack,
  markdown: string,
  limit = maxCacheBytes,
): void {
  const digest = validDigest(pin)

  if (guidanceDigest(markdown) !== digest) {
    throw new Error(
      `Refusing to cache pack content that does not match its pinned sha256 ${digest}. Check that the source still publishes the pinned version.`,
    )
  }

  const data = Buffer.from(
    markdown.replaceAll('\r\n', '\n').trim() + '\n',
    'utf8',
  )

  if (data.length > limit)
    throw new Error(
      `Refusing to cache pack content larger than ${limit} bytes.`,
    )

  if (!cacheDirectory(directory)) {
    mkdirSync(directory, { recursive: true })
    cacheDirectory(directory)
  }

  const target = cachePath(directory, digest)

  if (readVerified(target, digest, limit) !== undefined) return

  const temporary = join(
    directory,
    `.tmp-${process.pid}-${randomBytes(8).toString('hex')}`,
  )

  const fd = openSync(
    temporary,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      (constants.O_NOFOLLOW ?? 0),
    0o644,
  )

  try {
    try {
      writeFileSync(fd, data)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }

    try {
      linkSync(temporary, target)
    } catch (error) {
      if (errorCode(error) === 'EEXIST') {
        // Another command published first. Accept it only if it verifies; otherwise this throws and preserves it.
        if (readVerified(target, digest, limit) !== undefined) return

        throw error
      }

      if (
        !['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS'].includes(
          errorCode(error) ?? '',
        )
      )
        throw error

      // Filesystems without hard links: rename is still atomic; the content is digest-verified and re-checked here.
      if (entry(target)) {
        if (readVerified(target, digest, limit) !== undefined) return
      } else {
        renameSync(temporary, target)
      }
    }

    syncDirectory(directory)
  } finally {
    try {
      unlinkSync(temporary)
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
    }
  }
}

function syncDirectory(directory: string) {
  try {
    const fd = openSync(directory, constants.O_RDONLY)

    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  } catch {
    // Directory fsync is best effort and unsupported on some platforms.
  }
}
