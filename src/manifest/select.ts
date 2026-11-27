import { identifier, qualified, versionPattern, type Pin } from './parse.ts'
import { statSync, realpathSync, readFileSync, readdirSync } from 'node:fs'
import { record } from '../json/index.ts'
import {
  parseDescriptor,
  type Pack,
  resolvePack,
  materializeDescriptor,
} from '../catalog/index.ts'
import { join, relative, sep, isAbsolute, resolve } from 'node:path'
import {
  type LockedPack,
  guidanceDigest,
  readCachedPack,
} from '../lock/index.ts'
import { type PathValue, anchorPath } from '../files/index.ts'
import { type SourcePaths, isSplitSource } from './sources.ts'
import { listGithubDirectory, readGithubText } from '../github/index.ts'

export function packRequest(request: string) {
  const at = request.lastIndexOf('@')
  const name = at < 0 ? request : request.slice(0, at)
  const version = at < 0 ? undefined : request.slice(at + 1)
  if (
    (!identifier.test(name) && !qualified.test(name)) ||
    (version !== undefined && !versionPattern.test(version))
  ) {
    throw new Error(
      `Invalid pack request "${request}". Use name, source/name, or append @MAJOR.MINOR.PATCH.`,
    )
  }
  return { name, version }
}

export function sourceStat(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false })
  } catch (error) {
    if (record(error) && (error.code === 'ENOTDIR' || error.code === 'ELOOP'))
      return undefined
    throw error
  }
}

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
      `Pack resource "${path}" must be a regular file inside its pack directory.`,
    )
  }
  return readFileSync(file, 'utf8')
}

export type Selection = { pack: Pack; pin: Pin; lock: LockedPack }

type ResolveOptions = {
  version?: string
  locked?: LockedPack
  cache?: string
  offline?: boolean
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
    throw new Error(
      `Unknown pack source "${alias}". Configure it in atlas.json sources.`,
    )
  // Guidance packs read the guidance route of a split source.
  const source = isSplitSource(spec) ? spec.guidance : spec

  let version: string | undefined = requested
  let markdown: string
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
      throw new Error(
        `Cannot find a directory for local pack "${name}". Check sources.${alias} ("${source}") in atlas.json and ensure it contains a "${packName}" directory.`,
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
      version ??= chooseVersion(
        (await listGithubDirectory(source, commit, packName)).filter((file) =>
          file.endsWith('.json'),
        ),
      )
      if (!version)
        throw new Error(`GitHub pack "${name}" has no versioned descriptors.`)
      const path = `${packName}/${version}.json`
      const descriptor = packDescriptor(
        await readGithubText(source, commit, path),
        path,
        packName,
        version,
      )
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
    pin: { version, sha256 },
    lock: {
      version,
      source: location,
      sha256,
      ...(commit === undefined ? {} : { commit }),
    },
  }
}
