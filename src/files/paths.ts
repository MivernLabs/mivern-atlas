import { lstatSync, realpathSync } from 'node:fs'
import defaultPath, {
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep,
} from 'node:path'

// A location in the two forms Atlas needs. The written form keeps the spelling
// the user or host gave, so records and messages stay portable across machines
// where the same home is reached through different links. The resolved form
// follows every link and is the one safety checks and equality rely on.
export type PathValue = { written: string; resolved: string }

const unresolvableCodes = new Set([
  'ENOENT',
  'ELOOP',
  'ENOTDIR',
  'EACCES',
  'EPERM',
])

// A dangling link, a link loop, a file used as a folder or a folder Atlas may
// not search all mean the path cannot be resolved. Callers ignore such a path
// where it is optional and refuse to write through it.
export function isUnresolvable(error: unknown): boolean {
  return unresolvableCodes.has((error as NodeJS.ErrnoException)?.code ?? '')
}

// A folder or entry that Atlas may not search or read. Atlas then cannot show
// what lies at or behind that path.
export function isAccessDenied(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException)?.code

  return code === 'EACCES' || code === 'EPERM'
}

export function inside(root: string, path: string): boolean {
  const route = relative(root, path)

  return !isAbsolute(route) && route !== '..' && !route.startsWith(`..${sep}`)
}

// Resolve existing ancestors even when the target doesn't exist yet.
export function physicalPath(path: string): string {
  const entry = lstatSync(path, { throwIfNoEntry: false })

  if (entry) return realpathSync(path)

  const parent = dirname(path)

  return parent === path
    ? path
    : join(physicalPath(parent), relative(parent, path))
}

// Read each entry for links before resolving the path. The disk can resolve a
// different spelling for the same entry. A failed read or resolution means
// Atlas cannot classify the path.
export function pathLinkStatus(
  path: string,
): 'plain' | 'linked' | 'unreadable' {
  try {
    if (visibleLink(path)) return 'linked'

    physicalPath(path)
  } catch {
    return 'unreadable'
  }

  return 'plain'
}

// Walk from the root and stop at the first link. A failed entry read throws
// so the caller can report the path as unreadable.
function visibleLink(path: string): boolean {
  const parent = dirname(path)

  if (parent !== path && visibleLink(parent)) return true

  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true
}

// Whether a link at path or in a folder above it leads elsewhere. A path
// Atlas cannot resolve counts as one that does.
export function leadsThroughLink(path: string): boolean {
  try {
    return physicalPath(path) !== path
  } catch {
    return true
  }
}

export function tryPhysicalPath(path: string): string | undefined {
  try {
    return physicalPath(path)
  } catch (error) {
    if (isUnresolvable(error)) return undefined

    throw error
  }
}

export function pathValue(path: string, base?: string): PathValue {
  const written = base === undefined ? resolve(path) : resolve(base, path)

  return { written, resolved: physicalPath(written) }
}

export function tryPathValue(
  path: string,
  base?: string,
): PathValue | undefined {
  const written = base === undefined ? resolve(path) : resolve(base, path)
  const resolved = tryPhysicalPath(written)

  return resolved === undefined ? undefined : { written, resolved }
}

// Both forms must stay inside the root. The written form may be spelled from
// either form of the root, since callers build some paths from the resolved root.
export function contains(root: PathValue, path: PathValue): boolean {
  return (
    (inside(root.written, path.written) ||
      inside(root.resolved, path.written)) &&
    inside(root.resolved, path.resolved)
  )
}

// Atlas shows and stores paths with "/" on every platform, as git does, and
// reads a path the user types on Windows with either separator. Paths passed to
// filesystem calls keep the native form.
export function portablePath(path: string): string {
  return sep === '/' ? path : path.replaceAll(sep, '/')
}

function portable(route: string) {
  return portablePath(route) || '.'
}

// Stored routes follow one rule in schema 2 files. A route inside the anchor is
// a plain relative path, read from the written anchor so messages keep the
// user's spelling, and it names the same place from either form. A route that
// leaves the anchor climbs whichever folder the anchor really is, so it has one
// reading: relative to the anchor's resolved path. To store one, Atlas swaps
// only the longest prefix the target shares with the written anchor for its
// resolved form and resolves nothing else. A link in the home's own spelling
// drops out, while a link the target names, such as current -> v1, stays in the
// route. Without links in that prefix the result equals relative(anchor, target).
// Schema 1 files are read as earlier versions meant them (see src/manifest/parse.ts).
export function anchorRoute(anchor: PathValue, path: string): string {
  if (inside(anchor.written, path))
    return portable(relative(anchor.written, path))
  if (inside(anchor.resolved, path))
    return portable(relative(anchor.resolved, path))

  const shared = sharedPrefix(anchor.written, path)

  // A target on another drive shares nothing with the anchor and stays absolute, as before.
  if (shared === undefined) return portablePath(path)

  const base = tryPhysicalPath(shared) ?? shared

  return portable(relative(anchor.resolved, join(base, relative(shared, path))))
}

// The deepest folder of `anchor` that contains `target`, or undefined when they
// share no root, as with two Windows drives.
export function sharedPrefix(
  anchor: string,
  target: string,
  path: typeof posix = defaultPath,
): string | undefined {
  for (let shared = anchor; ; shared = path.dirname(shared)) {
    const route = path.relative(shared, target)

    if (
      !path.isAbsolute(route) &&
      route !== '..' &&
      !route.startsWith(`..${path.sep}`)
    )
      return shared
    if (path.dirname(shared) === shared) return undefined
  }
}

// Whether a stored route leaves its anchor, after normalizing steps such as "./../x".
export function leavesAnchor(route: string): boolean {
  const normalized = posix.normalize(portablePath(route))

  return normalized === '..' || normalized.startsWith('../')
}

// The folder a stored route is read from. See anchorRoute for the rule.
export function anchorBase(anchor: PathValue, route: string): string {
  return leavesAnchor(route) ? anchor.resolved : anchor.written
}

export function anchorPath(anchor: PathValue, route: string): string {
  return resolve(anchorBase(anchor, route), route)
}

// Two spellings name the same place when their resolved forms match.
export function samePlace(first: string, second: string): boolean {
  if (first === second) return true

  const resolved = tryPhysicalPath(first)

  return resolved !== undefined && resolved === tryPhysicalPath(second)
}

// A short label for messages: relative when the path is spelled from either
// form of the root, and the full path otherwise.
export function displayPath(
  root: PathValue,
  path: string,
  prefix = '',
): string {
  const base = [root.written, root.resolved].find((form) => inside(form, path))

  return portablePath(base === undefined ? path : prefix + relative(base, path))
}

// A local skill request as stored: a route from the home or project with "./",
// or an absolute path when the skill shares no folder with it, as on another drive.
export function localRequest(
  route: string,
  path: typeof posix = defaultPath,
): string {
  return path.isAbsolute(route) ? route : './' + (route === '.' ? '' : route)
}
