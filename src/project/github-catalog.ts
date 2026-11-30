import {
  materializeDescriptor,
  packDescription,
  packDescriptor,
} from '../catalog/index.ts'
import {
  GithubRateLimitError,
  githubCatalogFiles,
  checkGithubInterrupt,
  type GithubSource,
} from '../github/index.ts'
import { readCachedCatalog, writeCachedCatalog } from '../lock/index.ts'
import {
  githubPackLocation,
  isSourceAlias,
  latestPackVersion,
} from '../manifest/index.ts'
import { errorMessage } from '../errors/index.ts'
import { record } from '../json/index.ts'
import { destination, type ProjectContext } from './context.ts'

type CatalogEntry = {
  name: string
  version: string
  description: string | null
}

type SkippedPack = { name: string; reason: string }

type GithubCatalog = {
  packs: CatalogEntry[]
  skipped: SkippedPack[]
}

function githubCatalogIdentity(source: GithubSource): string {
  return JSON.stringify([1, githubPackLocation(source), source.ref])
}

export function cachedGithubCatalog(
  context: ProjectContext,
  source: GithubSource,
): GithubCatalog | undefined {
  const cached = readCachedCatalog(
    destination(context, context.cache),
    githubCatalogIdentity(source),
  )

  if (cached === undefined) return undefined

  const value: unknown = JSON.parse(cached)

  if (
    !record(value) ||
    !Array.isArray(value.packs) ||
    !Array.isArray(value.skipped) ||
    !(value.packs as unknown[]).every(isCatalogEntry) ||
    !(value.skipped as unknown[]).every(isSkippedPack)
  )
    throw new Error(
      'The cached GitHub catalog has an invalid format. Move it aside, then rerun atlas packs.',
    )

  return {
    packs: value.packs as CatalogEntry[],
    skipped: value.skipped as SkippedPack[],
  }
}

function isSkippedPack(value: unknown): value is SkippedPack {
  return (
    record(value) &&
    typeof value.name === 'string' &&
    isSourceAlias(value.name) &&
    typeof value.reason === 'string'
  )
}

function isCatalogEntry(value: unknown): value is CatalogEntry {
  return (
    record(value) &&
    typeof value.name === 'string' &&
    isSourceAlias(value.name) &&
    typeof value.version === 'string' &&
    latestPackVersion([value.version]) === value.version &&
    (typeof value.description === 'string' || value.description === null)
  )
}

export async function fetchGithubCatalog(
  context: ProjectContext,
  alias: string,
  source: GithubSource,
): Promise<GithubCatalog> {
  const listing = (repository: string) =>
    context.onProgress?.([`Listing packs from ${repository}`])

  try {
    const catalog = await readGithubCatalog(source, listing)

    writeCachedCatalog(
      destination(context, context.cache),
      githubCatalogIdentity(source),
      JSON.stringify(catalog),
    )

    return catalog
  } catch (error) {
    if (error instanceof GithubRateLimitError)
      throw error.forOperation(`list packs from source ${alias}`)

    throw error
  }
}

async function readGithubCatalog(
  source: GithubSource,
  listing: (repository: string) => void,
): Promise<GithubCatalog> {
  const { files, read } = await githubCatalogFiles(source, undefined, listing)
  const folders = new Map<string, string[]>()

  for (const path of files.keys()) {
    const [folder, descriptor, ...rest] = path.split('/')

    if (
      !folder ||
      !isSourceAlias(folder) ||
      !descriptor?.endsWith('.json') ||
      rest.length
    )
      continue

    const versions = folders.get(folder) ?? []
    versions.push(descriptor)
    folders.set(folder, versions)
  }

  const versions = [...folders].flatMap(([name, paths]) => {
    const version = latestPackVersion(paths)

    return version === undefined ? [] : [{ name, version }]
  })

  const catalog: GithubCatalog = { packs: [], skipped: [] }

  if (versions.length === 0) return catalog

  const readText = await read()

  for (const { name, version } of versions) {
    checkGithubInterrupt()

    try {
      const path = `${name}/${version}.json`

      const descriptor = packDescriptor(
        await readText(path),
        path,
        name,
        version,
      )

      const rules = new Map<string, string>()

      for (const resource of descriptor.resources) {
        if (resource.kind === 'instructions')
          rules.set(resource.path, await readText(`${name}/${resource.path}`))
      }

      const pack = materializeDescriptor(descriptor, (path) => rules.get(path)!)
      catalog.packs.push({ name, version, description: packDescription(pack) })
    } catch (error) {
      checkGithubInterrupt()
      catalog.skipped.push({ name, reason: errorMessage(error) })
    }
  }

  return catalog
}
