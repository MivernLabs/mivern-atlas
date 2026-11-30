import { AtlasError } from '../errors/index.ts'
import { record } from '../json/index.ts'
import { checkGithubInterrupt } from './cancellation.ts'
import { gitBlobId, maxFileBytes } from './repository.ts'
import {
  commitPattern,
  parseCommit,
  parseSource,
  unsafeSegment,
  type GithubSource,
} from './source.ts'
import {
  getArchive,
  getJson,
  repositoryMissing,
  unexpected,
  type Fetch,
  type GithubProgress,
} from './transport.ts'

type BlobEntry = { sha: string; size: number }

type CatalogFiles = {
  files: ReadonlyMap<string, BlobEntry>
  read: () => Promise<(path: string) => Promise<string>>
}

export class GithubCatalogArchiveMismatch extends Error {}

export async function githubCatalogFiles(
  source: GithubSource,
  fetcher: Fetch = fetch,
  onProgress?: GithubProgress,
): Promise<CatalogFiles> {
  const target = parseSource(source)
  const sha = parseCommit(source.ref)
  const base = target.base.join('/')
  const where = base || 'the repository root'
  const context = `list ${where} in ${target.label} at ${sha}`

  const tree = await getJson(
    fetcher,
    target,
    `/git/trees/${sha}?recursive=1`,
    context,
    onProgress,
  )

  const missingDirectory = () =>
    new AtlasError(
      'github-directory-missing',
      `Cannot find directory ${where} in ${target.label} at commit ${sha}.`,
      { next: ['Check the source path.'] },
    )

  if (tree === undefined)
    throw (
      (await repositoryMissing(fetcher, target, onProgress)) ??
      missingDirectory()
    )

  if (
    !record(tree) ||
    !Array.isArray(tree.tree) ||
    typeof tree.truncated !== 'boolean'
  )
    throw unexpected(context)

  if (tree.truncated)
    throw new Error(
      `Could not ${context}. GitHub truncated the repository tree.`,
    )

  const files = new Map<string, BlobEntry>()
  const prefix = base ? `${base}/` : ''
  let found = base === ''

  for (const entry of tree.tree as unknown[]) {
    if (!record(entry) || typeof entry.path !== 'string')
      throw unexpected(context)

    if (entry.path === base) {
      if (entry.type !== 'tree' || entry.mode !== '040000')
        throw new Error(`${where} in ${target.label} is not a directory.`)

      found = true
    }

    if (!entry.path.startsWith(prefix) || entry.type !== 'blob') continue
    if (entry.mode !== '100644' && entry.mode !== '100755') continue

    const path = entry.path.slice(prefix.length)
    const parts = path.split('/')

    if (
      parts.some(
        (part) =>
          !part || part === '.' || part === '..' || unsafeSegment.test(part),
      )
    )
      continue

    if (
      typeof entry.sha !== 'string' ||
      !commitPattern.test(entry.sha) ||
      typeof entry.size !== 'number' ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      files.has(path)
    )
      throw unexpected(context)

    files.set(path, { sha: entry.sha, size: entry.size })
  }

  if (!found) throw missingDirectory()

  return {
    files,
    async read() {
      const context = `read the archive for ${target.label} at ${sha}`

      const tar = await getArchive(
        fetcher,
        target,
        `/tarball/${sha}`,
        context,
        onProgress,
      )

      if (tar === undefined)
        throw (
          (await repositoryMissing(fetcher, target, onProgress)) ??
          new Error(`Could not ${context}. GitHub returned HTTP 404.`)
        )

      let archive: Map<string, File>

      try {
        archive = await new Bun.Archive(tar).files()
      } catch {
        throw new Error(
          `Could not ${context}. GitHub returned an invalid tar archive.`,
        )
      }

      checkGithubInterrupt()

      const contents = new Map<string, File>()

      for (const [name, file] of archive) {
        // GitHub puts all paths under a generated top-level directory.
        const slash = name.indexOf('/')

        if (slash === -1) continue

        const path = name.slice(slash + 1)

        if (!path.startsWith(prefix)) continue

        const relative = path.slice(prefix.length)

        if (files.has(relative)) contents.set(relative, file)
      }

      return async (path) => {
        const entry = files.get(path)
        const file = contents.get(path)

        if (!entry) throw new Error(`Cannot find ${path} in the catalog.`)

        if (entry.size > maxFileBytes)
          throw new Error(
            `${path} exceeds the ${maxFileBytes / 1024 / 1024} MiB pack file limit.`,
          )

        if (!file)
          throw new GithubCatalogArchiveMismatch(
            `The GitHub archive for ${target.label} is missing ${path}. Rerun your command.`,
          )

        const bytes = await file.bytes()

        if (bytes.length !== entry.size || gitBlobId(bytes) !== entry.sha)
          throw new GithubCatalogArchiveMismatch(
            `${path} in the GitHub archive for ${target.label} does not match its Git object ID. Rerun your command.`,
          )

        return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      }
    },
  }
}
