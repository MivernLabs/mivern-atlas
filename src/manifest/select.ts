import { realpathSync } from 'node:fs'
import { join, relative, sep, isAbsolute, resolve } from 'node:path'
import { quantity, scopedCommand, type OnProgress } from '../output/index.ts'
import {
  type PackDescriptor,
  packDescriptor,
  type Pack,
  resolvePack,
  materializeDescriptor,
} from '../catalog/index.ts'
import {
  type LockedPack,
  guidanceDigest,
  readCachedPack,
} from '../lock/index.ts'
import { portablePath, type PathValue, anchorPath } from '../files/index.ts'
import {
  GithubFileMissing,
  listGithubDirectory,
  readGithubText,
  type GithubSource,
  type GithubProgress,
} from '../github/index.ts'
import {
  type SourcePaths,
  isSplitSource,
  readLocalPackText,
  sourceStat,
} from './sources.ts'
import { type Pin } from './parse.ts'
import { identifier, qualified } from './pack-name.ts'
import {
  missingLocalPackError,
  unknownSourceError,
  versionListingError,
} from './pack-refusals.ts'

import {
  githubPackLocation,
  latestPackVersion,
  localPackFiles,
} from './pack-files.ts'

export class PackVersionMissing extends Error {}

export class CachedPackMissing extends Error {
  constructor(
    readonly pack: string,
    options?: { flags: string | undefined },
  ) {
    const flags = options ? options.flags : ''

    super(
      `No verified cached copy of "${pack}". Run ${scopedCommand('atlas sync', flags)} online first.`,
    )
  }
}

async function readGithubPackDescriptor(
  source: GithubSource,
  name: string,
  version: string,
  onProgress?: GithubProgress,
): Promise<PackDescriptor> {
  const path = `${name}/${version}.json`

  const raw = await readGithubText(
    source,
    source.ref,
    path,
    undefined,
    onProgress,
  )

  return packDescriptor(raw, path, name, version)
}

function readResource(directory: string, path: string) {
  const file = realpathSync(join(directory, path))
  const route = relative(directory, file)

  if (
    route === '..' ||
    route.startsWith(`..${sep}`) ||
    isAbsolute(route) ||
    !sourceStat(file)?.isFile()
  ) {
    throw new Error(
      `Pack resource "${portablePath(path)}" must be a regular file inside its pack directory.`,
    )
  }

  return readLocalPackText(file)
}

export type Selection = {
  pack: Pack
  pin: Pin
  lock: LockedPack
  skillPaths?: readonly string[]
}

type ResolveOptions = {
  version?: string
  locked?: LockedPack
  cache?: string
  offline?: boolean
  flags?: string | undefined
  knownPacks?: readonly string[]
  onProgress?: OnProgress | undefined
  beforeRemote?: (() => Promise<void>) | undefined
  checking?: number
}

export async function selectPack(
  root: string | PathValue,
  sources: SourcePaths | undefined,
  name: string,
  pin?: Pin,
  options: ResolveOptions = {},
): Promise<Selection> {
  const prepared = preparePack(root, sources, name, pin, options)

  return typeof prepared === 'function' ? prepared() : prepared
}

// Resolve bundled and local packs now. Defer GitHub requests until the caller starts them.
export function preparePack(
  root: string | PathValue,
  sources: SourcePaths | undefined,
  name: string,
  pin?: Pin,
  options: ResolveOptions = {},
): Selection | (() => Promise<Selection>) {
  const requested =
    typeof pin === 'string' ? pin : (pin?.version ?? options.version)

  if (identifier.test(name) && (pin === undefined || typeof pin === 'string')) {
    const pack = resolvePack(name, requested)

    return {
      pack,
      pin: pack.version,
      lock: {
        version: pack.version,
        sha256: guidanceDigest(pack.markdown),
        source: 'atlas',
      },
    }
  }

  const [, alias, packName] = qualified.exec(name) ?? []

  if (!alias || !packName || typeof pin === 'string') {
    throw new Error(
      `Invalid pack name "${name}". Use a bundled name or source/name.`,
    )
  }

  const spec =
    sources && Object.hasOwn(sources, alias) ? sources[alias] : undefined

  if (spec === undefined)
    throw unknownSourceError(
      alias,
      sources,
      'flags' in options ? options.flags : '',
    )

  // Guidance packs read the guidance route of a split source.
  const source = isSplitSource(spec) ? spec.guidance : spec

  const missing = {
    name,
    alias,
    packName,
    known: options.knownPacks ?? [],
  }

  const commit = typeof source === 'string' ? undefined : source.ref

  const location =
    typeof source === 'string' ? `path:${source}` : githubPackLocation(source)

  const finish = (pack: Pack, skillPaths?: readonly string[]): Selection => {
    const { version } = pack
    const markdown = pack.markdown.replaceAll('\r\n', '\n').trim()
    const sha256 = guidanceDigest(markdown)

    if (pin && pin.sha256 !== sha256) {
      throw new Error(
        `${commit ? 'GitHub' : 'Local'} pack ${name}@${version} changed. Restore its contents and publish changes under a new version file.`,
      )
    }

    return {
      pack: { ...pack, name, markdown },
      ...(skillPaths?.length ? { skillPaths } : {}),
      pin: { version, sha256 },
      lock: {
        version,
        source: location,
        sha256,
        ...(commit === undefined ? {} : { commit }),
      },
    }
  }

  if (typeof source === 'string') {
    // A personal source is a route from the home. See anchorRoute for how it is read.
    const directory = join(
      typeof root === 'string'
        ? resolve(root, source)
        : anchorPath(root, source),
      packName,
    )

    if (!sourceStat(directory)?.isDirectory())
      throw missingLocalPackError(missing, source, directory)

    const files = localPackFiles(directory)

    const version = requested ?? latestPackVersion(files)

    if (!version)
      throw new PackVersionMissing(
        `Local pack "${name}" has no versioned pack files.`,
      )

    const descriptorPath = join(directory, `${version}.json`)

    if (files.includes(`${version}.json`)) {
      if (!sourceStat(descriptorPath)?.isFile())
        throw new Error(
          `Pack descriptor ${name}/${version}.json must be a regular file.`,
        )

      const descriptor = packDescriptor(
        readLocalPackText(descriptorPath),
        `${name}/${version}.json`,
        packName,
        version,
      )

      const skillPaths = descriptor.resources
        .filter(({ kind }) => kind === 'skill')
        .map(({ path }) => path)

      const base = realpathSync(directory)

      const pack = materializeDescriptor(descriptor, (path) =>
        readResource(base, path),
      )

      return finish(pack, skillPaths)
    }

    const path = join(directory, `${version}.md`)

    if (!sourceStat(path)?.isFile()) {
      throw new Error(
        `Local pack ${name}@${version} must resolve to a regular Markdown file or descriptor. Check ${version}.md in the pack directory, including any link target.`,
      )
    }

    return finish({ name, version, markdown: readLocalPackText(path) })
  }

  const { ref } = source
  const locked = options.locked

  const cached =
    locked &&
    locked.version === requested &&
    locked.source === location &&
    locked.commit === ref &&
    pin?.sha256 === locked.sha256 &&
    options.cache
      ? readCachedPack(options.cache, locked)
      : undefined

  if (cached !== undefined && requested !== undefined)
    return finish({ name, version: requested, markdown: cached })

  if (options.offline)
    throw new CachedPackMissing(
      name,
      'flags' in options ? { flags: options.flags } : undefined,
    )

  return async () => {
    if (options.beforeRemote) await options.beforeRemote()

    const { onProgress, checking } = options

    const resolving = (repository: string) =>
      onProgress?.([`Resolving ${name} from ${repository}`])

    const listing =
      checking === undefined
        ? resolving
        : () =>
            onProgress?.([`Checking ${quantity(checking, 'pack')} for updates`])

    let version = requested

    if (version === undefined) {
      try {
        const files = await listGithubDirectory(
          source,
          ref,
          packName,
          undefined,
          listing,
        )

        version = latestPackVersion(
          files.filter((file) => file.endsWith('.json')),
        )
      } catch (error) {
        throw versionListingError(error, missing)
      }
    }

    if (!version)
      throw new PackVersionMissing(
        `GitHub pack "${name}" has no versioned descriptors.`,
      )

    const descriptor = await readGithubPackDescriptor(
      source,
      packName,
      version,
      resolving,
    ).catch((error: unknown) => {
      if (error instanceof GithubFileMissing)
        throw new PackVersionMissing(error.message, { cause: error })

      throw error
    })

    const skillPaths = descriptor.resources
      .filter(({ kind }) => kind === 'skill')
      .map(({ path }) => path)

    const resources = new Map<string, string>()

    for (const entry of descriptor.resources) {
      if (entry.kind === 'instructions')
        resources.set(
          entry.path,
          await readGithubText(
            source,
            ref,
            `${packName}/${entry.path}`,
            undefined,
            resolving,
          ),
        )
    }

    const pack = materializeDescriptor(descriptor, (path) => {
      const text = resources.get(path)

      if (text === undefined)
        throw new Error(`Missing GitHub resource "${path}".`)

      return text
    })

    return finish(pack, skillPaths)
  }
}
