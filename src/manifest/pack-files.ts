import { readdirSync, realpathSync, type Dirent, type Stats } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  inside,
  isAccessDenied,
  isUnresolvable,
  portablePath,
  readLookupMessage,
  type ReadKind,
} from '../files/index.ts'
import { type GithubSource } from '../github/index.ts'
import { identifier, versionPattern } from './pack-name.ts'
import { readLocalPackText, sourceStat } from './sources.ts'

export function packFileVersions(files: readonly string[]): string[] {
  const versions = files
    .map((file) => file.replace(/\.(?:json|md)$/, ''))
    .filter((version) => versionPattern.test(version))

  return [...new Set(versions)].sort((a, b) => Bun.semver.order(b, a))
}

export function latestPackVersion(
  files: readonly string[],
): string | undefined {
  return packFileVersions(files)[0]
}

type UnreadablePackFolder = (name: string, error: unknown) => void

export function localPackFolders(
  catalog: string,
  { onUnreadable }: { onUnreadable?: UnreadablePackFolder } = {},
): string[] {
  const entries = readCatalogEntries(catalog).filter(({ name }) =>
    identifier.test(name),
  )

  return packFolderNames(catalog, entries, onUnreadable)
}

export function catalogPackFolders(
  catalog: string,
  onUnreadable: UnreadablePackFolder,
): { name: string; validName: boolean }[] {
  const entries = readCatalogEntries(catalog)

  return packFolderNames(catalog, entries, (name, error) => {
    if (identifier.test(name)) onUnreadable(name, error)
  }).map((name) => ({ name, validName: identifier.test(name) }))
}

function readCatalogEntries(catalog: string): Dirent[] {
  let entries

  try {
    entries = readdirSync(catalog, { withFileTypes: true })
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(catalog, 'directory'), { cause: error })
  }

  return entries
    .filter(({ name }) => !name.startsWith('.'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

function packFolderNames(
  catalog: string,
  entries: Dirent[],
  onUnreadable: UnreadablePackFolder | undefined,
): string[] {
  return entries
    .filter((entry) => {
      if (entry.isDirectory()) return true
      if (!entry.isSymbolicLink()) return false

      try {
        return sourceStat(join(catalog, entry.name))?.isDirectory() === true
      } catch (error) {
        if (onUnreadable === undefined) throw error

        onUnreadable(entry.name, error)

        return false
      }
    })
    .map(({ name }) => name)
}

export function localPackFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter(
      (file) =>
        (file.isFile() || file.isSymbolicLink()) &&
        /\.(json|md)$/.test(file.name),
    )
    .map((file) => file.name)
}

export function readLocalPackFiles(directory: string): string[] {
  try {
    return localPackFiles(directory)
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(directory, 'directory'), { cause: error })
  }
}

export function statLocalPackPath(
  path: string,
  kind: ReadKind,
): Stats | undefined {
  try {
    return sourceStat(path)
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(path, kind), { cause: error })
  }
}

export function resolveLocalPackPath(path: string, kind: ReadKind): string {
  try {
    return realpathSync(path)
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(path, kind), { cause: error })
  }
}

export function readLocalPackResource(
  directory: string,
  descriptor: string,
  path: string,
): string {
  const location = join(directory, path)

  try {
    const file = resolveLocalPackPath(location, 'file')

    if (!inside(directory, file)) throw resourceNotFile(path)

    const entry = statLocalPackPath(file, 'file')

    if (entry === undefined)
      throw missingListedResource(path, descriptor, 'file')

    if (!entry.isFile()) throw resourceNotFile(path)

    return readLocalPackText(file)
  } catch (error) {
    if (isUnresolvable(error))
      throw missingListedResource(path, descriptor, 'file', error)

    if ((error as NodeJS.ErrnoException).code === 'EISDIR')
      throw resourceNotFile(path)

    throw error
  }
}

function resourceNotFile(path: string): Error {
  return new Error(
    `Pack resource "${portablePath(path)}" must be a regular file inside its pack directory.`,
  )
}

export function missingListedResource(
  path: string,
  descriptor: string,
  kind: ReadKind,
  cause?: unknown,
): Error {
  const location = join(dirname(descriptor), path)

  const [resource, entry] =
    kind === 'directory'
      ? ['skill folder', 'folder']
      : ['instructions file', 'file']

  return new Error(
    `Cannot find the ${resource} "${portablePath(location)}" listed in pack descriptor "${portablePath(descriptor)}". Restore the ${entry} or correct its path in the descriptor.`,
    { cause },
  )
}

export function readLocalPackDescriptor(path: string): string {
  if (!statLocalPackPath(path, 'file')?.isFile()) {
    throw packDescriptorNotFile(path)
  }

  return readLocalPackText(path)
}

export function readLegacyLocalPack(
  directory: string,
  name: string,
  version: string,
): string {
  const path = join(directory, `${version}.md`)

  if (!statLocalPackPath(path, 'file')?.isFile()) {
    throw new Error(
      `Local pack ${name}@${version} must resolve to a regular Markdown file or descriptor. Check ${version}.md in the pack directory, including any link target.`,
    )
  }

  return readLocalPackText(path)
}

export function packDescriptorNotFile(path: string): Error {
  return new Error(
    `Pack descriptor "${portablePath(path)}" must be a regular file. Replace it with the descriptor file.`,
  )
}

export function githubPackRepository(repo: string): string {
  return repo.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '')
}

export function githubPackLocation(source: GithubSource): string {
  const repo = githubPackRepository(source.repo).toLowerCase()

  return `github:${repo}:${source.path ?? ''}`
}
