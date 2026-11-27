import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs'
import { join } from 'node:path'
import { type PackGroups } from './manifest.ts'
import { validateScopePath } from './scope-path.ts'

export type LockedPack = {
  version: string
  sha256: string
  source: string
  commit?: string
}
export type Lockfile = PackGroups<LockedPack> & { schema: 1 }

const label = 'atlas.lock.json'
const segment = '[a-z][a-z0-9-]*'
const packName = new RegExp(`^${segment}(?:/${segment})?$`)
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const digestPattern = /^[a-f0-9]{64}$/
const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const maxSourceLength = 2048
const maxCacheBytes = 8 * 1024 * 1024

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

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

// ---------------------------------------------------------------------------
// Lockfile codec

/** JSON.parse silently keeps the last duplicate key, which would lose data. Scan syntactically valid JSON for repeats. */
function findDuplicateKey(raw: string): string | undefined {
  const frames: ({ keys: Set<string>; expectKey: boolean } | null)[] = []
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index]!
    if (char === '{') frames.push({ keys: new Set(), expectKey: true })
    else if (char === '[') frames.push(null)
    else if (char === '}' || char === ']') frames.pop()
    else if (char === ',') {
      const top = frames[frames.length - 1]
      if (top) top.expectKey = true
    } else if (char === '"') {
      let end = index + 1
      while (raw[end] !== '"') end += raw[end] === '\\' ? 2 : 1
      const top = frames[frames.length - 1]
      if (top?.expectKey) {
        const key = JSON.parse(raw.slice(index, end + 1)) as string
        if (top.keys.has(key)) return key
        top.keys.add(key)
        top.expectKey = false
      }
      index = end
    }
  }
  return undefined
}

function validatePin(where: string, value: unknown): LockedPack {
  if (!record(value))
    throw new Error(
      `Invalid ${label}: ${where} must be an object with version, sha256 and source.`,
    )
  const unsupported = Object.keys(value).find(
    (key) => !['version', 'sha256', 'source', 'commit'].includes(key),
  )
  if (unsupported !== undefined) {
    throw new Error(
      `Invalid ${label}: unsupported field "${unsupported}" in ${where}. Check the file or use a compatible Atlas build.`,
    )
  }
  const { version, sha256, source, commit } = value
  if (typeof version !== 'string' || !versionPattern.test(version)) {
    throw new Error(
      `Invalid ${label}: ${where}.version must be an exact version such as 1.0.0.`,
    )
  }
  if (typeof sha256 !== 'string' || !digestPattern.test(sha256)) {
    throw new Error(
      `Invalid ${label}: ${where}.sha256 must be 64 lowercase hexadecimal characters.`,
    )
  }
  if (
    typeof source !== 'string' ||
    source.trim() === '' ||
    source !== source.trim() ||
    source.length > maxSourceLength ||
    /[\x00-\x1f\x7f]/.test(source)
  ) {
    throw new Error(
      `Invalid ${label}: ${where}.source must be a nonempty single-line string without surrounding whitespace, up to ${maxSourceLength} characters.`,
    )
  }
  if (
    commit !== undefined &&
    (typeof commit !== 'string' || !commitPattern.test(commit))
  ) {
    throw new Error(
      `Invalid ${label}: ${where}.commit must be a full lowercase Git commit SHA (40 or 64 hexadecimal characters).`,
    )
  }
  return {
    version,
    sha256,
    source,
    ...(commit === undefined ? {} : { commit }),
  }
}

function validateLock(value: unknown): Lockfile {
  if (!record(value))
    throw new Error(
      `Invalid ${label}: expected a JSON object with schema and packs.`,
    )
  if (value.schema !== 1) {
    throw new Error(
      `Invalid ${label}: unsupported schema ${JSON.stringify(value.schema) ?? '(missing)'}. This Atlas build reads schema 1.`,
    )
  }
  const unsupported = Object.keys(value).find(
    (key) => key !== 'schema' && key !== 'packs' && key !== 'scopes',
  )
  if (unsupported !== undefined) {
    throw new Error(
      `Invalid ${label}: unsupported field "${unsupported}". Check the file or use a compatible Atlas build.`,
    )
  }
  const packs = validatePacks(value.packs, 'packs')
  let scopes: Lockfile['scopes']
  if (Object.hasOwn(value, 'scopes')) {
    if (!record(value.scopes))
      throw new Error(`Invalid ${label}: scopes must be an object.`)
    scopes = Object.fromEntries(
      Object.entries(value.scopes).map(([path, scope]) => {
        validateScopePath(path)
        const where = `scopes[${JSON.stringify(path)}]`
        if (
          !record(scope) ||
          Object.keys(scope).length !== 1 ||
          !Object.hasOwn(scope, 'packs')
        ) {
          throw new Error(
            `Invalid ${label}: ${where} must contain only a packs object.`,
          )
        }
        return [path, { packs: validatePacks(scope.packs, `${where}.packs`) }]
      }),
    )
  }
  return { schema: 1, packs, ...(scopes === undefined ? {} : { scopes }) }
}

function validatePacks(value: unknown, where: string) {
  if (!record(value))
    throw new Error(`Invalid ${label}: ${where} must be an object.`)
  return Object.fromEntries(
    Object.entries(value).map(([name, pin]) => {
      if (!packName.test(name)) {
        throw new Error(
          `Invalid ${label}: pack name "${name}" is not allowed in ${where}. Use name or source/name with lowercase letters, digits and hyphens.`,
        )
      }
      return [name, validatePin(`${where}.${name}`, pin)]
    }),
  )
}

export function parseLockfile(raw: string): Lockfile {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error(
      `${label} is not valid JSON. Restore it from version control or remove it and run atlas sync to resolve the pins again.`,
    )
  }
  const duplicate = findDuplicateKey(raw)
  if (duplicate !== undefined) {
    throw new Error(
      `Invalid ${label}: duplicate key "${duplicate}". Resolve the conflict, keeping one entry.`,
    )
  }
  return validateLock(value)
}

/** Canonical form: validated, packs sorted by code point, fixed field order, two-space indent, trailing newline. */
export function serializeLockfile(lock: Lockfile): string {
  const valid = validateLock(lock)
  const sortedPacks = (packs: Lockfile['packs']) =>
    Object.fromEntries(
      Object.keys(packs)
        .sort()
        .map((name) => [name, packs[name]!]),
    )
  const paths = Object.keys(valid.scopes ?? {}).sort()
  const scopes = Object.fromEntries(
    paths.map((path) => [
      path,
      { packs: sortedPacks(valid.scopes![path]!.packs) },
    ]),
  )
  return (
    JSON.stringify(
      {
        schema: 1,
        packs: sortedPacks(valid.packs),
        ...(paths.length ? { scopes } : {}),
      },
      null,
      2,
    ) + '\n'
  )
}

// ---------------------------------------------------------------------------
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
      `The Atlas cache at ${directory} must be a real directory, not a symbolic link or file. Move it aside and rerun your command.`,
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
  const unexpected = `The cached file ${path} is not what its digest promises`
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
        `The cached pack at ${path} changed during removal. Rerun the command.`,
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
