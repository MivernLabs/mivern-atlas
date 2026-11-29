import { join } from 'node:path'
import {
  latestBundledPacks,
  packDescription,
  type Pack,
} from '../catalog/index.ts'
import { AtlasError } from '../errors/index.ts'
import { stat } from '../files/index.ts'
import {
  GithubRateLimitError,
  listGithubEntries,
  listGithubDirectory,
  type GithubSource,
} from '../github/index.ts'
import { type Lockfile, readCachedPack } from '../lock/index.ts'
import {
  type Manifest,
  githubPackLocation,
  isSourceAlias,
  latestPackVersion,
  localPackFiles,
  localPackFolders,
  readGithubPackDescriptor,
  selectPack,
  sourceStat,
} from '../manifest/index.ts'
import { mark } from '../output/index.ts'
import { destination, type ProjectContext } from './context.ts'
import { readLock } from './lockfile.ts'
import { manifestLocation, readManifest } from './manifest-file.ts'
import {
  scopeDirectory,
  unknownScopeError,
  validateProjectScope,
  validateScopeSpelling,
} from './scopes/index.ts'
import { guidanceRoute, sourceDirectory, sourceRoot } from './sources.ts'
import { validateState } from './write-lock.ts'

export type CatalogPack = {
  name: string
  version: string
  description: string | null
  selected: boolean
}

export async function listPacks(
  context: ProjectContext,
  { folder, offline }: { folder: string | undefined; offline: boolean },
): Promise<{
  packs: CatalogPack[]
  hasGithubSource: boolean
  sources: ReadonlyMap<string, string | GithubSource>
}> {
  if (folder !== undefined) validateProjectScope(context, folder)

  validateState(context)

  const location = manifestLocation(context)

  const manifest = stat(destination(context, location.path))
    ? readManifest(context, location)
    : undefined

  if (folder !== undefined) {
    const scopes = manifest?.scopes ?? {}
    const configured = Object.keys(scopes)
    validateScopeSpelling(folder, configured)

    try {
      scopeDirectory(context, folder, configured)
    } catch (error) {
      if (
        error instanceof AtlasError &&
        error.code === 'missing-scope-directory' &&
        !Object.hasOwn(scopes, folder)
      )
        throw unknownScopeError(folder, configured)

      throw error
    }
  }

  const sources = new Map(
    Object.entries(manifest?.sources ?? {}).map(([alias, spec]) => [
      alias,
      guidanceRoute(spec),
    ]),
  )

  const hasGithubSource = [...sources.values()].some(
    (route) => typeof route !== 'string',
  )

  const selected =
    folder === undefined ? manifest?.packs : manifest?.scopes?.[folder]?.packs

  const bundled = latestBundledPacks()

  const sourced = manifest
    ? await listSources(context, manifest, {
        label: location.label,
        offline,
        hasGithubSource,
      })
    : []

  const packs = [...bundled, ...sourced]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((pack) => ({
      name: pack.name,
      version: pack.version,
      description: packDescription(pack),
      selected: selected !== undefined && Object.hasOwn(selected, pack.name),
    }))

  return { packs, hasGithubSource, sources }
}

async function listSources(
  context: ProjectContext,
  manifest: Manifest,
  {
    label,
    offline,
    hasGithubSource,
  }: { label: string; offline: boolean; hasGithubSource: boolean },
): Promise<Pack[]> {
  const packs: Pack[] = []
  const sources = Object.entries(manifest.sources ?? {})

  const lock = hasGithubSource ? readLock(context) : undefined

  const remote: {
    alias: string
    source: GithubSource
    cached: Map<string, Map<string, Pack>>
  }[] = []

  for (const [alias, spec] of sources) {
    const source = guidanceRoute(spec)

    if (typeof source === 'string') {
      const directory = sourceDirectory(context, manifest, source)

      // A configured local folder may not be present in this checkout.
      if (!sourceStat(directory)?.isDirectory())
        throw new AtlasError(
          'missing-pack-catalog',
          `Cannot list local pack source "${alias}".`,
          {
            why: 'The configured catalog is missing or is not a directory.',
            next: [['Check the source path in ', mark('path', label), '.']],
          },
        )

      for (const name of localPackFolders(directory)) {
        const version = latestPackVersion(localPackFiles(join(directory, name)))

        if (version !== undefined)
          packs.push(
            await loadPack(context, manifest, `${alias}/${name}`, version),
          )
      }

      continue
    }

    const cached = cachedGithubPacks(context, lock, alias, source)

    if (offline) {
      for (const versions of cached.values()) {
        const latest = latestPackVersion([...versions.keys()])!
        packs.push(versions.get(latest)!)
      }

      continue
    }

    remote.push({ alias, source, cached })
  }

  for (const { alias, source, cached } of remote)
    packs.push(
      ...(await listGithubPacks(context, manifest, alias, source, cached)),
    )

  return packs
}

async function loadPack(
  context: ProjectContext,
  manifest: Manifest,
  name: string,
  version: string,
): Promise<Pack> {
  const selected = await selectPack(
    sourceRoot(context, manifest),
    manifest.sources,
    name,
    undefined,
    { version, onProgress: context.onProgress },
  )

  return selected.pack
}

async function listGithubPacks(
  context: ProjectContext,
  manifest: Manifest,
  alias: string,
  source: GithubSource,
  cached: ReadonlyMap<string, ReadonlyMap<string, Pack>>,
): Promise<Pack[]> {
  const packs: Pack[] = []

  const listing = (repository: string) =>
    context.onProgress?.([`Listing packs from ${repository}`])

  try {
    const entries = await listGithubEntries(
      source,
      source.ref,
      '',
      undefined,
      listing,
    )

    for (const { name, type } of entries) {
      if (type !== 'dir' || !isSourceAlias(name)) continue

      const files = await listGithubDirectory(
        source,
        source.ref,
        name,
        undefined,
        listing,
      )

      const version = latestPackVersion(
        files.filter((file) => file.endsWith('.json')),
      )

      if (version === undefined) continue

      const qualified = `${alias}/${name}`
      const cachedPack = cached.get(qualified)?.get(version)

      if (cachedPack === undefined) {
        packs.push(await loadPack(context, manifest, qualified, version))

        continue
      }

      const { description } = await readGithubPackDescriptor(
        source,
        name,
        version,
        listing,
      )

      packs.push(
        description === undefined ? cachedPack : { ...cachedPack, description },
      )
    }
  } catch (error) {
    if (error instanceof GithubRateLimitError)
      throw error.forOperation(`list packs from source ${alias}`)

    throw error
  }

  return packs
}

// The guidance cache stores content by digest. The lock supplies the names,
// versions and commit that identify that content.
function cachedGithubPacks(
  context: ProjectContext,
  lock: Lockfile | undefined,
  alias: string,
  source: GithubSource,
): Map<string, Map<string, Pack>> {
  const cached = new Map<string, Map<string, Pack>>()

  if (!lock) return cached

  const location = githubPackLocation(source)

  const groups = [
    lock.packs,
    ...Object.values(lock.scopes ?? {}).map(({ packs }) => packs),
  ]

  for (const group of groups) {
    for (const [name, entry] of Object.entries(group)) {
      if (
        !name.startsWith(`${alias}/`) ||
        entry.source !== location ||
        entry.commit !== source.ref
      )
        continue

      const versions = cached.get(name) ?? new Map<string, Pack>()

      if (versions.has(entry.version)) continue

      const markdown = readCachedPack(
        destination(context, context.cache),
        entry,
      )

      if (markdown === undefined) continue

      versions.set(entry.version, { name, version: entry.version, markdown })
      cached.set(name, versions)
    }
  }

  return cached
}
