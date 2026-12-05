import { createHash } from 'node:crypto'
import { record } from '../json/index.ts'
import { accessGithub } from './access.ts'
import { maxFileBytes } from './limits.ts'
import {
  type Fetch,
  type GithubProgress,
  getJson,
  encode,
  unexpected,
  repositoryMissing,
  privateHint,
} from './transport.ts'
import {
  type GithubSource,
  type Target,
  parseSource,
  parseCommit,
  parsePath,
} from './source.ts'

export class GithubFileMissing extends Error {}

export function gitBlobId(bytes: Uint8Array): string {
  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')
}

/** Reads a UTF-8 file at `path`, relative to the source path, from an exact commit. Symbolic links are refused. */
export async function readGithubFile(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
  onProgress?: GithubProgress,
): Promise<Uint8Array> {
  const target = parseSource(source)
  const sha = parseCommit(commit)
  const segments = [...target.base, ...parsePath(path, 'file path', false)]
  const full = segments.join('/')

  const missing = (active: Target) =>
    new GithubFileMissing(
      `Cannot find ${full} in ${active.label} at commit ${sha}. Check the source path and file name.${active.token ? privateHint(active) : ''}`,
    )

  return accessGithub({
    target,
    rest: (active) =>
      readRestFile(active, sha, segments, fetcher, onProgress, missing),
    async git(git) {
      onProgress?.(`github.com/${target.label}`)
      const snapshot = await git.snapshot(target, sha)
      const entry = snapshot.entries.get(full)

      if (!entry) throw missing(target)

      requireFile(target, full, entry.type)
      requireFileSize(target, full, entry.size)

      return verifyFile(
        await snapshot.read(entry),
        entry,
        `read ${full} from ${target.label} at ${sha}`,
      )
    },
  })
}

async function readRestFile(
  target: Target,
  sha: string,
  segments: string[],
  fetcher: Fetch,
  onProgress: GithubProgress | undefined,
  missing: (target: Target) => Error,
): Promise<Uint8Array> {
  const full = segments.join('/')
  const context = `read ${full} from ${target.label} at ${sha}`

  const value = await getJson(
    fetcher,
    target,
    `/contents/${encode(segments)}?ref=${sha}`,
    context,
    onProgress,
  )

  if (value === undefined) {
    throw (
      (await repositoryMissing(fetcher, target, onProgress)) ?? missing(target)
    )
  }

  if (Array.isArray(value)) requireFile(target, full, 'dir')
  if (!record(value) || typeof value.type !== 'string')
    throw unexpected(context)

  requireFile(target, full, value.path === full ? value.type : '')

  if (
    typeof value.size !== 'number' ||
    !Number.isSafeInteger(value.size) ||
    value.size < 0
  )
    throw unexpected(context)

  requireFileSize(target, full, value.size)

  if (
    value.encoding !== 'base64' ||
    typeof value.content !== 'string' ||
    typeof value.sha !== 'string'
  )
    throw unexpected(context)

  const encoded = value.content.replace(/\n/g, '')

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0)
    throw unexpected(context)

  return verifyFile(
    Buffer.from(encoded, 'base64'),
    { size: value.size, sha: value.sha },
    context,
  )
}

function requireFile(target: Target, path: string, type: string): void {
  if (type === 'dir')
    throw new Error(`${path} in ${target.label} is a directory, not a file.`)
  if (type !== 'file')
    throw new Error(
      `${path} in ${target.label} is not a regular file. Atlas does not follow symbolic links or submodules.`,
    )
}

function requireFileSize(target: Target, path: string, size: number): void {
  if (size > maxFileBytes) {
    throw new Error(
      `${path} in ${target.label} is ${size} bytes. Atlas reads source files up to ${maxFileBytes / 1024 / 1024} MiB.`,
    )
  }
}

function verifyFile(
  bytes: Uint8Array,
  entry: { size: number; sha: string },
  context: string,
): Uint8Array {
  if (bytes.length !== entry.size || gitBlobId(bytes) !== entry.sha) {
    throw new Error(
      `Could not ${context}. The content does not match its Git object ID. Try again.`,
    )
  }

  return bytes
}

export async function readGithubText(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
  onProgress?: GithubProgress,
): Promise<string> {
  const bytes = await readGithubFile(source, commit, path, fetcher, onProgress)

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(`${path} in ${source.repo} is not valid UTF-8 text.`)
  }
}

/**
 * Lists regular file names in `path`, relative to the source path ("" for the source root), at an exact commit.
 * Directories, symbolic links, submodules and names that are unsafe as path segments are omitted. Names are sorted.
 */
