import { createHash } from 'node:crypto'
import { record } from '../json/index.ts'
import { type Fetch, getJson, privateHint } from './transport.ts'
import {
  type Target,
  type GithubSource,
  parseSource,
  quote,
  commitPattern,
  parseCommit,
  parsePath,
  unsafeSegment,
} from './source.ts'

const maxFileBytes = 1024 * 1024

const maxDirectoryEntries = 1000

const maxTagDepth = 5

function encode(segments: string[]) {
  return segments.map(encodeURIComponent).join('/')
}

function unexpected(context: string) {
  return new Error(
    `Could not ${context}. GitHub returned an unexpected response.`,
  )
}

async function repositoryMissing(fetcher: Fetch, target: Target) {
  const context = `check ${target.label}`

  return (await getJson(fetcher, target, '', context)) === undefined
    ? new Error(
        `Cannot find GitHub repository ${target.label}.${privateHint(target)}`,
      )
    : undefined
}

/** Resolves the source ref to an exact commit SHA, peeling annotated tags. */
export async function resolveGithubCommit(
  source: GithubSource,
  fetcher: Fetch = fetch,
): Promise<string> {
  const target = parseSource(source)
  const { ref } = target

  if (ref.kind === 'commit') {
    const context = `verify commit ${ref.sha} in ${target.label}`

    const commit = await getJson(
      fetcher,
      target,
      `/git/commits/${ref.sha}`,
      context,
    )

    if (commit === undefined) {
      throw (
        (await repositoryMissing(fetcher, target)) ??
        new Error(
          `Cannot find commit ${ref.sha} in ${target.label}. Check the SHA.`,
        )
      )
    }

    if (!record(commit) || commit.sha !== ref.sha) throw unexpected(context)

    return ref.sha
  }

  const context = `resolve ref ${quote(ref.name)} in ${target.label}`

  const results = await Promise.all(
    ref.namespaces.map(async (namespace) => ({
      namespace,
      value: await getJson(
        fetcher,
        target,
        `/git/ref/${namespace}/${encode(ref.name.split('/'))}`,
        context,
      ),
    })),
  )

  const found = results.filter(({ value }) => value !== undefined)

  if (found.length > 1) {
    throw new Error(
      `GitHub ref ${quote(ref.name)} in ${target.label} names both a branch and a tag. Use refs/heads/${ref.name} or refs/tags/${ref.name}.`,
    )
  }

  const match = found[0]

  if (!match) {
    throw (
      (await repositoryMissing(fetcher, target)) ??
      new Error(
        `Cannot find ${ref.namespaces.length > 1 ? 'a branch or tag' : ref.namespaces[0] === 'heads' ? 'branch' : 'tag'} ${quote(ref.name)} in ${target.label}. Check the ref, or pin a full 40-character commit SHA.`,
      )
    )
  }

  const { namespace, value } = match

  if (!record(value) || value.ref !== `refs/${namespace}/${ref.name}`)
    throw unexpected(context)

  let object = value.object

  for (let depth = 0; depth <= maxTagDepth; depth++) {
    if (
      !record(object) ||
      typeof object.sha !== 'string' ||
      !commitPattern.test(object.sha)
    )
      throw unexpected(context)
    if (object.type === 'commit') return object.sha

    if (object.type !== 'tag' || depth === maxTagDepth) {
      throw new Error(
        `GitHub ref ${quote(ref.name)} in ${target.label} does not point to a commit. Use a branch, a commit tag or a full commit SHA.`,
      )
    }

    const tag = await getJson(
      fetcher,
      target,
      `/git/tags/${object.sha}`,
      context,
    )

    if (!record(tag) || tag.sha !== object.sha) throw unexpected(context)

    object = tag.object
  }

  throw unexpected(context)
}

function describe(segments: string[]) {
  return segments.length === 0 ? 'the repository root' : segments.join('/')
}

/** Reads a UTF-8 file at `path`, relative to the source path, from an exact commit. Symbolic links are refused. */
export async function readGithubFile(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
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
  )

  if (value === undefined) {
    throw (
      (await repositoryMissing(fetcher, target)) ??
      new Error(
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

  const blob = createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')

  if (bytes.length !== value.size || blob !== value.sha) {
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
): Promise<string> {
  const bytes = await readGithubFile(source, commit, path, fetcher)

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

  const value = await getJson(fetcher, target, route, context)

  if (value === undefined) {
    throw (
      (await repositoryMissing(fetcher, target)) ??
      new Error(
        `Cannot find directory ${where} in ${target.label} at commit ${sha}. Check the source path.`,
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
): Promise<string[]> {
  return (await listGithubEntries(source, commit, path, fetcher))
    .filter((entry) => entry.type === 'file')
    .map((entry) => entry.name)
}
