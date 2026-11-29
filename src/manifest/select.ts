import { realpathSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep, isAbsolute, resolve } from 'node:path'
import { AtlasError, suggest } from '../errors/index.ts'
import {
  parseDescriptor,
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
import { mark } from '../output/index.ts'
import {
  GithubRateLimitError,
  listGithubDirectory,
  readGithubText,
} from '../github/index.ts'
import { type SourcePaths, isSplitSource, sourceStat } from './sources.ts'
import { type Pin } from './parse.ts'
import { identifier, qualified, versionPattern } from './pack-name.ts'

function chooseVersion(files: string[]) {
  return files
    .map((file) => file.replace(/\.(?:json|md)$/, ''))
    .filter((version) => versionPattern.test(version))
    .sort((a, b) => Bun.semver.order(b, a))[0]
}

function packDescriptor(
  raw: string,
  label: string,
  expectedName: string,
  expectedVersion: string,
) {
  const descriptor = parseDescriptor(raw, label)

  if (
    descriptor.name !== expectedName ||
    descriptor.version !== expectedVersion
  ) {
    throw new Error(
      `Descriptor ${label} does not identify ${expectedName}@${expectedVersion}.`,
    )
  }

  return descriptor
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

  return readFileSync(file, 'utf8')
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
  knownPacks?: readonly string[]
}

export async function selectPack(
  root: string | PathValue,
  sources: SourcePaths | undefined,
  name: string,
  pin?: Pin,
  options: ResolveOptions = {},
): Promise<Selection> {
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
    throw new AtlasError('unknown-source', `Unknown pack source "${alias}".`, {
      diagnosticMessage: `Unknown pack source "${alias}". Configure it in atlas.json sources.`,
      why: 'atlas.json has no source with that alias.',
      next: [
        [
          'Run ',
          mark('command', `atlas source add ${alias} <path-or-repo>`),
          ' to register it.',
        ],
      ],
      suggestions: suggest(alias, Object.keys(sources ?? {})),
    })

  // Guidance packs read the guidance route of a split source.
  const source = isSplitSource(spec) ? spec.guidance : spec

  const prefix = `${alias}/`

  const lockedNames = (options.knownPacks ?? [])
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))

  const alternatives = (names: Iterable<string>) =>
    suggest(packName, names).map((candidate) => prefix + candidate)

  let version: string | undefined = requested
  let markdown: string
  let skillPaths: string[] | undefined
  let location: string
  let commit: string | undefined

  if (typeof source === 'string') {
    location = `path:${source}`

    // A personal source is a route from the home. See anchorRoute for how it is read.
    const directory = join(
      typeof root === 'string'
        ? resolve(root, source)
        : anchorPath(root, source),
      packName,
    )

    if (!sourceStat(directory)?.isDirectory()) {
      const catalog = resolve(directory, '..')

      const folders = sourceStat(catalog)?.isDirectory()
        ? readdirSync(catalog, { withFileTypes: true })
            .filter(
              (entry) =>
                identifier.test(entry.name) &&
                (entry.isDirectory() ||
                  (entry.isSymbolicLink() &&
                    sourceStat(join(catalog, entry.name))?.isDirectory())),
            )
            .map(({ name }) => name)
        : []

      const next = `Check sources.${alias} ("${portablePath(source)}") in atlas.json and ensure it contains a "${packName}" directory.`
      throw new AtlasError(
        'unknown-local-pack',
        `Cannot find a directory for local pack "${name}".`,
        {
          suggestions: alternatives([...folders, ...lockedNames]),
          next: [next],
          diagnosticMessage: `Cannot find a directory for local pack "${name}". ${next}`,
        },
      )
    }

    const files = readdirSync(directory, { withFileTypes: true })
      .filter(
        (file) =>
          (file.isFile() || file.isSymbolicLink()) &&
          /\.(json|md)$/.test(file.name),
      )
      .map((file) => file.name)

    version ??= chooseVersion(files)

    if (!version)
      throw new Error(`Local pack "${name}" has no versioned pack files.`)

    const descriptorPath = join(directory, `${version}.json`)

    if (files.includes(`${version}.json`)) {
      if (!sourceStat(descriptorPath)?.isFile())
        throw new Error(
          `Pack descriptor ${name}/${version}.json must be a regular file.`,
        )

      const descriptor = packDescriptor(
        readFileSync(descriptorPath, 'utf8'),
        `${name}/${version}.json`,
        packName,
        version,
      )

      skillPaths = descriptor.resources
        .filter(({ kind }) => kind === 'skill')
        .map(({ path }) => path)

      const base = realpathSync(directory)

      markdown = materializeDescriptor(descriptor, (path) =>
        readResource(base, path),
      ).markdown
    } else {
      const path = join(directory, `${version}.md`)

      if (!sourceStat(path)?.isFile()) {
        throw new Error(
          `Local pack ${name}@${version} must resolve to a regular Markdown file or descriptor. Check ${version}.md in the pack directory, including any link target.`,
        )
      }

      markdown = readFileSync(path, 'utf8')
    }
  } else {
    commit = source.ref

    const repo = source.repo
      .replace(/^https:\/\/github\.com\//, '')
      .replace(/\.git$/, '')
      .toLowerCase()

    location = `github:${repo}:${source.path ?? ''}`
    const locked = options.locked

    const cached =
      locked &&
      locked.version === version &&
      locked.source === location &&
      locked.commit === commit &&
      pin?.sha256 === locked.sha256 &&
      options.cache
        ? readCachedPack(options.cache, locked)
        : undefined

    if (cached !== undefined && version !== undefined) {
      markdown = cached
    } else {
      if (options.offline)
        throw new Error(
          `No verified cached copy of "${name}". Run atlas sync online first.`,
        )

      if (version === undefined) {
        try {
          const files = await listGithubDirectory(source, commit, packName)

          version = chooseVersion(
            files.filter((file) => file.endsWith('.json')),
          )
        } catch (error) {
          if (error instanceof GithubRateLimitError)
            throw error.forOperation(`list ${name} versions`)

          if (
            !(error instanceof AtlasError) ||
            error.code !== 'github-directory-missing'
          )
            throw error

          throw new AtlasError(error.code, error.what, {
            next: error.next,
            suggestions: alternatives(lockedNames),
          })
        }
      }

      if (!version)
        throw new Error(`GitHub pack "${name}" has no versioned descriptors.`)

      const path = `${packName}/${version}.json`

      const descriptor = packDescriptor(
        await readGithubText(source, commit, path),
        path,
        packName,
        version,
      )

      skillPaths = descriptor.resources
        .filter(({ kind }) => kind === 'skill')
        .map(({ path }) => path)

      const resources = new Map<string, string>()

      for (const entry of descriptor.resources) {
        if (entry.kind === 'instructions')
          resources.set(
            entry.path,
            await readGithubText(source, commit, `${packName}/${entry.path}`),
          )
      }

      markdown = materializeDescriptor(descriptor, (path) => {
        const text = resources.get(path)

        if (text === undefined)
          throw new Error(`Missing GitHub resource "${path}".`)

        return text
      }).markdown
    }
  }

  markdown = markdown.replaceAll('\r\n', '\n').trim()
  const sha256 = guidanceDigest(markdown)

  if (pin && pin.sha256 !== sha256) {
    throw new Error(
      `${commit ? 'GitHub' : 'Local'} pack ${name}@${version} changed. Restore its contents and publish changes under a new version file.`,
    )
  }

  return {
    pack: { name, version, markdown },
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
