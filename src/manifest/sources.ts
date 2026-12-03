import { isAbsolute, win32, resolve, dirname, basename } from 'node:path'
import { readFileSync, statSync, type Stats } from 'node:fs'
import { record } from '../json/index.ts'
import { type GithubSource } from '../github/index.ts'
import {
  portablePath,
  type PathValue,
  anchorRoute,
  decodeStateText,
  isAccessDenied,
  readLookupMessage,
} from '../files/index.ts'
import { parseDescriptor } from '../catalog/index.ts'

// A schema 2 source can name one folder for guidance packs and another for
// skills. The upgrade writes it for a schema 1 source whose guidance pins and
// skills read different folders, so both keep reading what they read before.
export type SplitSource = { guidance: string; skills: string }

export type SourceSpec = string | GithubSource | SplitSource

export function isSplitSource(
  source: SourceSpec | undefined,
): source is SplitSource {
  return typeof source === 'object' && source !== null && 'guidance' in source
}

// The sources as skills read them: a split source becomes its skills route.
export function skillSources(sources: SourcePaths | undefined) {
  return sources === undefined
    ? undefined
    : Object.fromEntries(
        Object.entries(sources).map(([alias, source]) => [
          alias,
          isSplitSource(source) ? source.skills : source,
        ]),
      )
}

export type SourcePaths = Record<string, SourceSpec>

export function isLocalSourcePath(path: string): boolean {
  return (
    Boolean(path.trim()) &&
    !/[\x00-\x1f]/.test(path) &&
    !isAbsolute(path) &&
    !win32.isAbsolute(path) &&
    !/^[a-z]+:/i.test(path)
  )
}

// A relative route as Atlas stores it in atlas.json. A route the parser would
// read as something else, such as a folder named "a:b" that looks like a
// scheme, gets a "./" prefix. Absolute routes stay as they are.
export function storedRoute(route: string): string {
  if (isLocalSourcePath(route) || isAbsolute(route) || win32.isAbsolute(route))
    return route

  return isLocalSourcePath(`./${route}`) ? `./${route}` : route
}

export function isGithubSubdir(path: string): boolean {
  return path
    .split('/')
    .every(
      (part) => /^[a-z0-9_.-]+$/i.test(part) && part !== '.' && part !== '..',
    )
}

// Unlike readStateText, this follows links, because a local pack file can be a link to a regular file.
export function readLocalPackText(path: string): string {
  let bytes: Uint8Array

  try {
    bytes = readFileSync(path)
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(path, 'file'), { cause: error })
  }

  return decodeStateText(bytes, path)
}

export function locateDirectPack(root: PathValue, path: string, cwd: string) {
  const file = resolve(cwd, path)
  let entry: Stats | undefined

  try {
    entry = sourceStat(file)
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(file, 'file'), { cause: error })
  }

  if (!entry?.isFile()) {
    throw new Error(
      `Pack descriptor "${portablePath(path)}" must be a regular file. Replace it with the descriptor file.`,
    )
  }

  const descriptor = parseDescriptor(
    readLocalPackText(file),
    portablePath(path),
  )

  const directory = dirname(file)

  if (
    basename(directory) !== descriptor.name ||
    basename(file) !== `${descriptor.version}.json`
  ) {
    throw new Error(
      'Use a versioned descriptor at <catalog>/<pack>/<version>.json.',
    )
  }

  // The working directory is physical and the root keeps its spelling, so relate both forms.
  return {
    path: storedRoute(anchorRoute(root, dirname(directory))),
    descriptor,
  }
}

export function sourceStat(path: string): Stats | undefined {
  try {
    return statSync(path, { throwIfNoEntry: false })
  } catch (error) {
    if (record(error) && (error.code === 'ENOTDIR' || error.code === 'ELOOP'))
      return undefined

    throw error
  }
}
