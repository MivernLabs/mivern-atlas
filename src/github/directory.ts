import { AtlasError } from '../errors/index.ts'
import { record } from '../json/index.ts'
import { accessGithub } from './access.ts'
import { maxDirectoryEntries } from './limits.ts'
import {
  type GithubSource,
  type Target,
  parseSource,
  parseCommit,
  parsePath,
  unsafeSegment,
} from './source.ts'
import {
  type Fetch,
  type GithubProgress,
  getJson,
  encode,
  unexpected,
  repositoryMissing,
  privateHint,
} from './transport.ts'

function describe(segments: string[]) {
  return segments.length === 0 ? 'the repository root' : segments.join('/')
}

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

  const missing = (active: Target) =>
    new AtlasError(
      'github-directory-missing',
      `Cannot find directory ${where} in ${target.label} at commit ${sha}.${active.token ? privateHint(active) : ''}`,
      { next: ['Check the source path.'] },
    )

  return accessGithub({
    target,
    rest: (active) =>
      listRestEntries(active, sha, segments, fetcher, onProgress, missing),
    async git(git) {
      onProgress?.(`github.com/${target.label}`)
      const snapshot = await git.snapshot(target, sha)
      const directory = segments.join('/')

      if (directory) {
        const entry = snapshot.entries.get(directory)

        if (!entry) throw missing(target)
        if (entry.type !== 'dir')
          throw new Error(`${where} in ${target.label} is not a directory.`)
      }

      const prefix = directory ? directory + '/' : ''
      const entries = []

      for (const { path, type } of snapshot.entries.values()) {
        if (!path.startsWith(prefix) || path === directory) continue

        const name = path.slice(prefix.length)

        if (!name.includes('/')) entries.push({ name, type })
      }

      return directoryEntries(target, where, entries)
    },
  })
}

async function listRestEntries(
  target: Target,
  sha: string,
  segments: string[],
  fetcher: Fetch,
  onProgress: GithubProgress | undefined,
  missing: (target: Target) => Error,
): Promise<{ name: string; type: string }[]> {
  const where = describe(segments)
  const context = `list ${where} in ${target.label} at ${sha}`

  const route =
    segments.length === 0
      ? `/contents?ref=${sha}`
      : `/contents/${encode(segments)}?ref=${sha}`

  const value = await getJson(fetcher, target, route, context, onProgress)

  if (value === undefined) {
    throw (
      (await repositoryMissing(fetcher, target, onProgress)) ?? missing(target)
    )
  }

  if (!Array.isArray(value))
    throw new Error(`${where} in ${target.label} is not a directory.`)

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

    entries.push({ name: entry.name, type: entry.type })
  }

  return directoryEntries(target, where, entries)
}

function directoryEntries(
  target: Target,
  where: string,
  entries: { name: string; type: string }[],
): { name: string; type: string }[] {
  if (entries.length >= maxDirectoryEntries) {
    throw new Error(
      `${where} in ${target.label} has ${maxDirectoryEntries} or more entries. Split the packs into smaller directories.`,
    )
  }

  return entries
    .filter(
      ({ name }) => name !== '.' && name !== '..' && !unsafeSegment.test(name),
    )
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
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
