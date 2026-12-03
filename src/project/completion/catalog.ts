import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  bundledPackVersions,
  bundledSkills,
  packDescription,
  packDescriptor,
  resolvePack,
} from '../../catalog/index.ts'
import { type GithubSource } from '../../github/index.ts'
import { readCachedPack, type Lockfile } from '../../lock/index.ts'
import {
  githubPackLocation,
  localPackFiles,
  localPackFolders,
  packFileVersions,
  readLocalPackText,
  skillSources,
  sourceStat,
  type Manifest,
  type Pin,
} from '../../manifest/index.ts'
import { destination, type ProjectContext } from '../context.ts'
import { readLock } from '../lockfile.ts'
import { guidanceRoute, sourceDirectory } from '../sources.ts'

export type Candidate = {
  value: string
  description?: string | null
}

function pinnedVersion(pin: Pin | undefined): string | undefined {
  return typeof pin === 'string' ? pin : pin?.version
}

export function bundledDescription(name: string, version?: string) {
  if (
    !bundledPackVersions(name).some(
      (item) => version === undefined || item === version,
    )
  )
    return undefined

  return packDescription(resolvePack(name, version))
}

export function bundledCandidates(
  manifest: Manifest,
  names: readonly string[],
  prefix: string,
  skills: boolean,
): Candidate[] {
  return names.flatMap((name) => {
    if (!matchesName(name, prefix)) return []

    const versions = bundledPackVersions(name)

    const versionsToOffer = prefix.includes('@')
      ? versions
      : [
          skills
            ? (pinnedVersion(manifest.packs[name]) ?? versions[0]!)
            : versions[0]!,
        ]

    return versionsToOffer
      .filter(
        (version) =>
          (!prefix.includes('@') || `${name}@${version}`.startsWith(prefix)) &&
          (!skills ||
            bundledSkills.some(
              (skill) => skill.pack === name && skill.version === version,
            )),
      )
      .map((version) => ({
        value: prefix.includes('@') ? `${name}@${version}` : name,
        description: bundledDescription(name, version),
      }))
  })
}

function matchesName(name: string, prefix: string): boolean {
  const at = prefix.indexOf('@')

  return at === -1 ? name.startsWith(prefix) : name === prefix.slice(0, at)
}

export function localPackMetadata(
  directory: string,
  name: string,
  version: string,
  files: readonly string[],
): { description: string | null; skills: boolean } | undefined {
  const descriptor = files.includes(`${version}.json`)
  const file = join(directory, `${version}.${descriptor ? 'json' : 'md'}`)

  if (!files.includes(`${version}.${descriptor ? 'json' : 'md'}`))
    return undefined

  try {
    if (!sourceStat(file)?.isFile()) return undefined

    const raw = readLocalPackText(file)

    if (!descriptor) {
      return {
        description: packDescription({ name, version, markdown: raw }),
        skills: false,
      }
    }

    const parsed = packDescriptor(raw, file, name, version)

    return {
      description: parsed.description ?? null,
      skills: parsed.resources.some(({ kind }) => kind === 'skill'),
    }
  } catch {
    return undefined
  }
}

function localCandidates(
  directory: string,
  alias: string,
  manifest: Manifest,
  prefix: string,
  skills: boolean,
): Candidate[] {
  return localPackFolders(directory).flatMap((pack) => {
    const name = `${alias}/${pack}`

    if (!matchesName(name, prefix)) return []

    const folder = join(directory, pack)
    const files = localPackFiles(folder)
    const versions = packFileVersions(files)

    if (versions.length === 0) return []

    const versionsToOffer = prefix.includes('@')
      ? versions
      : [
          skills
            ? (pinnedVersion(manifest.packs[name]) ?? versions[0]!)
            : versions[0]!,
        ]

    return versionsToOffer.flatMap((version) => {
      const value = prefix.includes('@') ? `${name}@${version}` : name

      if (!value.startsWith(prefix)) return []

      const metadata = localPackMetadata(folder, pack, version, files)

      return metadata && (!skills || metadata.skills)
        ? [{ value, description: metadata.description }]
        : []
    })
  })
}

export function remoteCandidates(
  context: ProjectContext,
  lock: Lockfile | undefined,
  alias: string,
  source: GithubSource,
  prefix: string,
): Candidate[] {
  if (!lock) return []

  const location = githubPackLocation(source)

  const matches = [
    lock.packs,
    ...Object.values(lock.scopes ?? {}).map(({ packs }) => packs),
  ]
    .flatMap((group) => Object.entries(group))
    .filter(
      ([name, pin]) =>
        name.startsWith(`${alias}/`) &&
        matchesName(name, prefix) &&
        pin.source === location &&
        pin.commit === source.ref,
    )
    .sort(([, a], [, b]) => Bun.semver.order(b.version, a.version))

  const results = new Map<string, Candidate>()

  for (const [name, pin] of matches) {
    const value = prefix.includes('@') ? `${name}@${pin.version}` : name

    if (!value.startsWith(prefix) || results.has(value)) continue

    // A lock entry names the pack. Its optional digest-addressed cache holds
    // Markdown, which can supply a description even without the descriptor.
    const raw = readCachedPack(destination(context, context.cache), pin)

    const description =
      raw === undefined
        ? undefined
        : packDescription({ name, version: pin.version, markdown: raw })

    results.set(value, { value, description })
  }

  return [...results.values()]
}

export function catalogCandidates(
  context: ProjectContext,
  manifest: Manifest,
  names: readonly string[],
  prefix: string,
  skills: boolean,
): Candidate[] {
  const candidates = bundledCandidates(manifest, names, prefix, skills)
  const sources = skills ? skillSources(manifest.sources) : manifest.sources
  let lock: Lockfile | undefined
  let readLockfile = false

  for (const [alias, spec] of Object.entries(sources ?? {})) {
    const qualifier = `${alias}/`

    if (!prefix.startsWith(qualifier) && !qualifier.startsWith(prefix)) continue

    const source = guidanceRoute(spec)

    if (!skills && qualifier.startsWith(prefix)) {
      candidates.push({ value: qualifier, description: 'Catalog source' })
    }

    if (typeof source === 'string') {
      const directory = skills
        ? resolve(realpathSync(context.root), source)
        : sourceDirectory(context, manifest, source)

      candidates.push(
        ...localCandidates(directory, alias, manifest, prefix, skills),
      )
    } else if (!skills) {
      if (!readLockfile) {
        lock = readLock(context)
        readLockfile = true
      }

      candidates.push(...remoteCandidates(context, lock, alias, source, prefix))
    }
  }

  return candidates
}
