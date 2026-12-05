import { randomBytes } from 'node:crypto'
import {
  openSync,
  constants,
  closeSync,
  unlinkSync,
  mkdirSync,
  writeFileSync,
  fsyncSync,
  linkSync,
  renameSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  portablePath,
  fileIdentity,
  fileChange,
  type FileChange,
} from '../files/index.ts'
import { type LockedPack, digestPattern } from './lockfile.ts'
import {
  type Identify,
  errorCode,
  guidanceDigest,
  entry,
  readCacheFile,
  readVerified,
} from './cache-file.ts'

const maxCacheBytes = 8 * 1024 * 1024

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

export function ensureIgnoredPackCache(directory: string): void {
  if (!cacheDirectory(directory)) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    cacheDirectory(directory)
  }

  const path = join(directory, '.gitignore')

  try {
    writeFileSync(path, '*\n', { flag: 'wx' })
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error

    if (!entry(path)?.isFile())
      throw new Error(
        `The Atlas cache ignore file at ${portablePath(path)} must be a regular file.`,
      )
  }
}

type CacheOptions = { limit?: number; identify?: Identify }

// Both caches store digest-named files and create their ignore file once.
export function cacheIgnoreChange(directory: string): FileChange | undefined {
  const path = join(directory, '.gitignore')

  if (!entry(path)) return fileChange(path, undefined, '*\n')
}

export function cachedPackChange(
  directory: string,
  pin: LockedPack,
  markdown: string,
  limit = maxCacheBytes,
): FileChange | undefined {
  const data = cacheData(pin, markdown, limit)

  if (readCachedPack(directory, pin, { limit }) !== undefined) return

  return fileChange(cachePath(directory, pin.sha256), undefined, data)
}

/** Returns verified Markdown for the pin, or undefined when it is not cached. Throws on corrupt, edited or unsafe entries. */
export function readCachedPack(
  directory: string,
  pin: LockedPack,
  options: CacheOptions = {},
): string | undefined {
  return verifiedPack(directory, pin, options)?.text
}

function verifiedPack(
  directory: string,
  pin: LockedPack,
  { limit = maxCacheBytes, identify = fileIdentity }: CacheOptions,
) {
  const digest = validDigest(pin)

  if (!cacheDirectory(directory)) return undefined

  return readVerified(cachePath(directory, digest), digest, { limit, identify })
}

// Plans the removal of the pin's cache file. The plan and the removal take
// the identity from the read that verified the content, so a file that
// replaced the verified one, even with the same content, stays.
export function planCachedPackRemoval(
  directory: string,
  pin: LockedPack,
  { identify = fileIdentity }: Pick<CacheOptions, 'identify'> = {},
) {
  const planned = verifiedPack(directory, pin, { identify })

  if (planned === undefined) return

  const path = cachePath(directory, pin.sha256)
  const subject = `The cached pack at ${portablePath(path)}`

  return () => {
    const current = verifiedPack(directory, pin, { identify })

    if (current === undefined) return

    if (current.identity !== planned.identity) {
      throw new Error(`${subject} changed during removal. Rerun the command.`)
    }

    unlinkSync(path)
  }
}

export function checkedPackCacheText(
  markdown: string,
  limit = maxCacheBytes,
): string {
  const text = markdown.replaceAll('\r\n', '\n').trim() + '\n'

  if (Buffer.byteLength(text, 'utf8') > limit) {
    throw new Error(
      `Refusing to cache pack content larger than ${limit} bytes.`,
    )
  }

  return text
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
  const data = cacheData(pin, markdown, limit)
  const digest = pin.sha256
  const target = cachePath(directory, digest)

  publishCacheFile(
    directory,
    target,
    data,
    () => readVerified(target, digest, { limit, identify: fileIdentity })?.text,
  )
}

function cacheData(pin: LockedPack, markdown: string, limit: number): Buffer {
  const digest = validDigest(pin)

  if (guidanceDigest(markdown) !== digest) {
    throw new Error(
      `Refusing to cache pack content that does not match its pinned sha256 ${digest}. Check that the source still publishes the pinned version.`,
    )
  }

  const data = Buffer.from(checkedPackCacheText(markdown, limit), 'utf8')

  return data
}

export function readCachedCatalog<T>(
  directory: string,
  identity: string,
  parse: (catalog: string) => T,
): T | undefined {
  if (!cacheDirectory(directory)) return undefined

  const path = catalogPath(directory, identity)

  return readCacheFile(
    path,
    { limit: maxCacheBytes, identify: fileIdentity, kind: 'catalog' },
    (text, subject) => {
      const digest = text.slice(0, 64)
      const body = text.slice(65)

      if (
        text[64] !== '\n' ||
        digest !== guidanceDigest(`${identity}\n${body}`)
      )
        throw new Error(
          `${subject}. Move it aside, then rerun your command to fetch the catalog again.`,
        )

      try {
        return parse(body)
      } catch (error) {
        throw new Error(
          `The cached catalog at ${portablePath(path)} has an invalid format. Move it aside, then rerun your command.`,
          { cause: error },
        )
      }
    },
  )
}

export function writeCachedCatalog(
  directory: string,
  identity: string,
  catalog: string,
): void {
  const digest = guidanceDigest(`${identity}\n${catalog}`)
  const data = Buffer.from(`${digest}\n${catalog}\n`)

  if (data.length > maxCacheBytes)
    throw new Error(
      `Refusing to cache a catalog larger than ${maxCacheBytes} bytes.`,
    )

  ensureIgnoredPackCache(directory)

  publishCacheFile(directory, catalogPath(directory, identity), data, () =>
    readCachedCatalog(directory, identity, (body) => body),
  )
}

function catalogPath(directory: string, identity: string): string {
  return join(directory, `catalog-${guidanceDigest(identity)}.cache`)
}

function publishCacheFile(
  directory: string,
  target: string,
  data: Buffer,
  readExisting: () => string | undefined,
): void {
  if (!cacheDirectory(directory)) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    cacheDirectory(directory)
  }

  if (readExisting() !== undefined) return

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
        if (readExisting() !== undefined) return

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
        if (readExisting() !== undefined) return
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
