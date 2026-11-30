import { createHash } from 'node:crypto'
import { AtlasError } from '../errors/index.ts'
import { record } from '../json/index.ts'
import {
  type Fetch,
  type GithubProgress,
  getJson,
  encode,
  unexpected,
  repositoryMissing,
} from './transport.ts'
import {
  type GithubSource,
  parseSource,
  parseCommit,
  parsePath,
  unsafeSegment,
} from './source.ts'

export const maxFileBytes = 1024 * 1024

const maxDirectoryEntries = 1000

function describe(segments: string[]) {
  return segments.length === 0 ? 'the repository root' : segments.join('/')
}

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
      (await repositoryMissing(fetcher, target, onProgress)) ??
      new GithubFileMissing(
        `Cannot find ${full} in ${target.label} at commit ${sha}. Check the source path and file name.`,
      )
    )
  }

  if (Array.isArray(value))
    throw new Error(`${full} in ${target.label} is a directory, not a file.`)
  if (!record(value) || typeof value.type !== 'string')
    throw unexpected(context)

  if (value.type !== 'file' || value.path !== full) {
    throw new Error(
      `${full} in ${target.label} is not a regular file. Atlas does not follow symbolic links or submodules.`,
    )
  }

  if (
    typeof value.size !== 'number' ||
    !Number.isSafeInteger(value.size) ||
    value.size < 0
  )
    throw unexpected(context)

  if (value.size > maxFileBytes) {
    throw new Error(
      `${full} in ${target.label} is ${value.size} bytes. Atlas reads source files up to ${maxFileBytes / 1024 / 1024} MiB.`,
    )
  }

  if (
    value.encoding !== 'base64' ||
    typeof value.content !== 'string' ||
    typeof value.sha !== 'string'
  )
    throw unexpected(context)

  const encoded = value.content.replace(/\n/g, '')

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0)
    throw unexpected(context)

  const bytes = Buffer.from(encoded, 'base64')

  if (bytes.length !== value.size || gitBlobId(bytes) !== value.sha) {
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
export async function listGithubEntries(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
  onProgress?: GithubProgress,
) {
  const target = parseSource(source)
  const sha = parseCommit(commit)
  const segments = [...target.base, ...parsePath(path, 'directory path', true)]
  const where = describe(segments)
  const context = `list ${where} in ${target.label} at ${sha}`

  const route =
    segments.length === 0
      ? `/contents?ref=${sha}`
      : `/contents/${encode(segments)}?ref=${sha}`

  const value = await getJson(fetcher, target, route, context, onProgress)

  if (value === undefined) {
    throw (
      (await repositoryMissing(fetcher, target, onProgress)) ??
      new AtlasError(
        'github-directory-missing',
        `Cannot find directory ${where} in ${target.label} at commit ${sha}.`,
        { next: ['Check the source path.'] },
      )
    )
  }

  if (!Array.isArray(value))
    throw new Error(`${where} in ${target.label} is not a directory.`)

  if (value.length >= maxDirectoryEntries) {
    throw new Error(
      `${where} in ${target.label} has ${maxDirectoryEntries} or more entries. Split the packs into smaller directories.`,
    )
  }

  const prefix = segments.length === 0 ? '' : `${segments.join('/')}/`
  const seen = new Set<string>()
  const entries: { name: string; type: string }[] = []

  for (const entry of value) {
    if (
      !record(entry) ||
      typeof entry.name !== 'string' ||
      typeof entry.type !== 'string' ||
      entry.name === '' ||
      entry.name.includes('/') ||
      entry.path !== prefix + entry.name ||
      seen.has(entry.name)
    ) {
      throw unexpected(context)
    }

    seen.add(entry.name)

    if (
      entry.name !== '.' &&
      entry.name !== '..' &&
      !unsafeSegment.test(entry.name)
    ) {
      entries.push({ name: entry.name, type: entry.type })
    }
  }

  return entries.sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )
}

export async function listGithubDirectory(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
  onProgress?: GithubProgress,
): Promise<string[]> {
  return (await listGithubEntries(source, commit, path, fetcher, onProgress))
    .filter((entry) => entry.type === 'file')
    .map((entry) => entry.name)
}
