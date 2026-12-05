import { basename, join } from 'node:path'
import {
  latestBundledPacks,
  packDescription,
  type Pack,
} from '../catalog/index.ts'
import { AtlasError, errorMessage } from '../errors/index.ts'
import { stat } from '../files/index.ts'
import { record } from '../json/index.ts'
import { type GithubSource } from '../github/index.ts'
import { type Lockfile, readCachedPack } from '../lock/index.ts'
import {
  type Manifest,
  githubPackLocation,
  latestPackVersion,
  localPackFiles,
  localPackFolders,
  selectPack,
  sourceStat,
} from '../manifest/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'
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
import { cachedGithubCatalog, fetchGithubCatalog } from './github-catalog.ts'

export type CatalogPack = {
  name: string
  version: string
  description: string | null
  selected: boolean
}

export async function listPacks(
  context: ProjectContext,
  {
    folder,
    offline,
    cache = 'read-write',
  }: {
    folder: string | undefined
    offline: boolean
    cache?: 'read-only' | 'read-write'
  },
): Promise<{
  packs: CatalogPack[]
  hasGithubSource: boolean
  sources: ReadonlyMap<string, string | GithubSource>
  warnings: OutputLine[]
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

  const bundled = latestBundledPacks().map(catalogEntry)
  const warnings: OutputLine[] = []

  const sourced = manifest
    ? await listSources(context, manifest, {
        label: location.label,
        offline,
        hasGithubSource,
        warnings,
        cache,
      })
    : []

  const packs = [...bundled, ...sourced]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((pack) => ({
      name: pack.name,
      version: pack.version,
      description: pack.description,
      selected: selected !== undefined && Object.hasOwn(selected, pack.name),
    }))

  return { packs, hasGithubSource, sources, warnings }
}

async function listSources(
  context: ProjectContext,
  manifest: Manifest,
  {
    label,
    offline,
    hasGithubSource,
    warnings,
    cache,
  }: {
    label: string
    offline: boolean
    hasGithubSource: boolean
    warnings: OutputLine[]
    cache: 'read-only' | 'read-write'
  },
): Promise<Omit<CatalogPack, 'selected'>[]> {
  const packs: Omit<CatalogPack, 'selected'>[] = []
  const sources = Object.entries(manifest.sources ?? {})

  const lock = hasGithubSource ? readLock(context) : undefined

  const remote: {
    alias: string
    source: GithubSource
    catalog: ReturnType<typeof cachedGithubCatalog>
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

      const warn = (name: string, error: unknown) =>
        warnings.push(skippedPack(`${alias}/${name}`, localPackProblem(error)))

      for (const name of localPackFolders(directory, { onUnreadable: warn })) {
        const qualified = `${alias}/${name}`

        try {
          const version = latestPackVersion(
            localPackFiles(join(directory, name)),
          )

          if (version !== undefined) {
            const pack = await loadPack(context, manifest, qualified, version)
            packs.push(catalogEntry(pack))
          }
        } catch (error) {
          warn(name, error)
        }
      }

      continue
    }

    // Verify the existing lock cache before using the online listing or going
    // to GitHub. Offline listing still draws only from that lock cache.
    const cached = cachedGithubPacks(context, lock, alias, source)

    if (offline) {
      for (const versions of cached.values()) {
        const latest = latestPackVersion([...versions.keys()])!
        packs.push(catalogEntry(versions.get(latest)!))
      }

      continue
    }

    remote.push({
      alias,
      source,
      catalog: cachedGithubCatalog(context, source),
    })
  }

  for (const { alias, source, catalog: prepared } of remote) {
    const catalog =
      prepared ??
      cachedGithubCatalog(context, source) ??
      (await fetchGithubCatalog(context, alias, source, cache))

    for (const pack of catalog.packs)
      packs.push({ ...pack, name: `${alias}/${pack.name}` })

    for (const { name, reason } of catalog.skipped)
      warnings.push(skippedPack(`${alias}/${name}`, reason))
  }

  return packs
}

function catalogEntry(pack: Pack): Omit<CatalogPack, 'selected'> {
  return {
    name: pack.name,
    version: pack.version,
    description: packDescription(pack),
  }
}

function localPackProblem(error: unknown): string {
  if (
    record(error) &&
    typeof error.path === 'string' &&
    typeof error.code === 'string'
  )
    return `Cannot read "${basename(error.path)}".`

  return errorMessage(error)
}

function skippedPack(name: string, reason: string): OutputLine {
  const detail = Bun.stripANSI(reason)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return toned('warning', [
    'Skipped pack ',
    mark('pack', name),
    '.',
    ...(detail ? [' ', detail] : []),
  ])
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
