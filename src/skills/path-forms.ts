import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
  win32,
} from 'node:path'
import {
  physicalPath,
  portablePath,
  UnsafeDestination,
} from '../files/index.ts'

// The spellings of a protected skill path that guidance must not reach: the
// path as recorded and as it resolves through today's links.

// A link whose target is missing, a loop, or a file in place of a folder.
// Recovery leaves such a link alone, so it does not stop a guidance write.
const brokenCodes = new Set(['ENOENT', 'ELOOP', 'ENOTDIR'])

const maxLinks = 40

// A path that Atlas cannot resolve for another reason, such as a folder it
// may not search, may lead into a copy, so it stops the write instead of
// counting as no path.
export function pathForms(path: string): string[] {
  try {
    return [...new Set(resolvedForms(path))]
  } catch (error) {
    const code = errorCode(error)

    if (code === undefined) throw error

    throw new UnsafeDestination(unresolvedMessage(path, code), { cause: error })
  }
}

// The recorded form and the forms of the deepest folder above the path that
// resolves, for a path whose own resolution may fail for any reason.
export function fallbackForms(path: string): string[] {
  let base = path

  for (;;) {
    try {
      const below = relative(base, path)

      const forms = resolvedForms(base).map((form) => join(form, below))

      return [...new Set([path, ...forms])]
    } catch (error) {
      if (errorCode(error) === undefined) throw error
      if (dirname(base) === base) return [path]

      base = dirname(base)
    }
  }
}

function resolvedForms(path: string, followed = new Set<string>()): string[] {
  let physical: string

  try {
    physical = physicalPath(path)
  } catch (error) {
    if (!brokenCodes.has(errorCode(error) ?? '')) throw error

    return brokenForms(path, error, followed)
  }

  return physical === path ? [path] : [path, physical]
}

// The forms of a path through a broken link: the link, spelled through the
// folders above it, and the path it leads to, each with the rest of the path
// below it. Guidance that would create the missing path is then refused.
function brokenForms(
  path: string,
  error: unknown,
  followed: Set<string>,
): string[] {
  const link = brokenLink(path)

  if (link === undefined) {
    // A file stands where the path needs a folder, so nothing exists below it.
    if (errorCode(error) === 'ENOTDIR') return [path, ...deepestForm(path)]

    throw error
  }

  const rest = relative(link, path)
  const folder = physicalPath(dirname(link))
  const forms = [path, join(folder, basename(link), rest)]

  // A loop leads back to a link already followed, which adds no path.
  if (followed.has(link)) return forms

  if (followed.size >= maxLinks)
    throw Object.assign(new Error(`Too many links at ${path}`), {
      code: 'ELOOP',
    })

  followed.add(link)
  const target = linkTarget(folder, link)

  // A target that names no single path keeps only the link, as a loop does.
  if (target === undefined) return forms

  return [...forms, ...resolvedForms(join(target, rest), followed)]
}

// The first link along the path that Atlas cannot follow to an entry.
function brokenLink(path: string): string | undefined {
  const { root } = parse(path)
  let current = root

  for (const part of relative(root, path).split(sep)) {
    current = join(current, part)
    let entry

    try {
      entry = lstatSync(current, { throwIfNoEntry: false })
    } catch (error) {
      if (errorCode(error) === 'ENOTDIR') return undefined

      throw error
    }

    if (!entry) return undefined
    if (!entry.isSymbolicLink()) continue

    try {
      realpathSync(current)
    } catch (error) {
      if (brokenCodes.has(errorCode(error) ?? '')) return current

      throw error
    }
  }

  return undefined
}

// Where a link leads. The longest part of the target that exists resolves
// through the system before the rest joins it, so a ".." there climbs the
// folder that a link before it leads to, as POSIX reads it. POSIX climbs only
// through a folder that exists, so a ".." after a missing part or a broken
// link names no single path, and the set keeps only the link, as it does for
// a drive-relative Windows target. A broken link without a ".." after it is
// followed by the caller. A Windows target arrives with its ".." already
// collapsed by windowsLinkPath, so the rule that keeps only the link acts
// only on POSIX.
function linkTarget(folder: string, link: string): string | undefined {
  const parts = targetParts(folder, link)

  if (parts === undefined) return undefined

  const found = existingPart(parts)
  const rest = found === undefined ? parts : parts.slice(found.count)

  if (rest.includes('..')) return undefined
  if (found === undefined) return resolve(parts.join(sep))
  if (found.real !== undefined) return join(found.real, ...rest)

  const parent = realPath(parts.slice(0, found.count - 1))

  return join(parent, parts[found.count - 1]!, ...rest)
}

function targetParts(folder: string, link: string): string[] | undefined {
  const text = readlinkSync(link)

  if (process.platform !== 'win32')
    return (isAbsolute(text) ? text : `${folder}/${text}`).split('/')

  const path = windowsLinkPath(text, {
    folder,
    root: () => win32.parse(realpathSync.native(folder)).root,
    volume: mountedVolume,
  })

  return path?.split(/[\\/]/)
}

// What a Windows link target is read against: the folder that holds the
// link, the root of the volume that really holds that folder, and the
// mounted root of a volume named by its GUID.
type WindowsLinkFolder = {
  folder: string
  root: () => string
  volume: (name: string) => string | undefined
}

// The path a Windows link names, read from the folder that holds it. A target
// rooted at "\" takes the root of the volume that really holds that folder,
// as Windows reads it, never a subst letter and never the drive Atlas runs
// from. A target that names a volume by its GUID takes the root where that
// volume is mounted. Windows reads ".." in a target as text, so the path
// collapses it before any folder is looked up. A drive-relative target such
// as "D:x" depends on the current folder on that drive of each process that
// opens the link, so it names no single path. So do a UNC target without a
// share, such as "\\srv", which Windows would otherwise read on the current
// drive, and a volume GUID that no mounted volume has.
export function windowsLinkPath(
  text: string,
  { folder, root, volume }: WindowsLinkFolder,
): string | undefined {
  const named = /^\\(?:\\\?|\?\?)\\(volume\{[0-9a-f-]+\})(?:[\\/](.*))?$/i.exec(
    text,
  )

  if (named) {
    const mounted = volume(named[1]!)

    if (mounted === undefined) return undefined

    return win32.normalize(win32.join(mounted, named[2] ?? ''))
  }

  const target = windowsTarget(text)

  if (/^[a-z]:(?![\\/])/i.test(target)) return undefined
  if (/^[\\/]{2}[^\\/]*[\\/]*$/.test(target)) return undefined

  if (/^[\\/](?![\\/])/.test(target))
    return win32.normalize(root() + target.slice(1))

  if (win32.isAbsolute(target)) return win32.normalize(target)

  return win32.normalize(win32.join(folder, target))
}

// The root where Windows mounts the volume of this GUID name, such as "C:\".
// A volume that is not mounted, or one without a drive or folder, has none.
function mountedVolume(name: string): string | undefined {
  let mounted: string

  try {
    mounted = realpathSync.native(`\\\\?\\${name}\\`)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined

    throw error
  }

  return mounted.startsWith('\\\\?\\') ? undefined : mounted
}

// A junction or a link can report its target with a \??\ or \\?\ prefix.
export function windowsTarget(text: string): string {
  if (/^\\(?:\\\?|\?\?)\\UNC\\/i.test(text)) return `\\\\${text.slice(8)}`

  return text.replace(/^\\(?:\\\?|\?\?)\\/, '')
}

// The longest part of the target that exists, with its resolved form, or
// without one when that part ends in a broken link.
function existingPart(
  parts: string[],
): { count: number; real?: string } | undefined {
  // A UNC path names no folder above its \\server\share root.
  const unc = parts[0] === '' && parts[1] === '' && process.platform === 'win32'

  for (let count = parts.length; count > (unc ? 3 : 1); count--) {
    const prefix = parts.slice(0, count)
    let entry

    try {
      entry = lstatSync(prefix.join(sep), { throwIfNoEntry: false })
    } catch (error) {
      if (brokenCodes.has(errorCode(error) ?? '')) continue

      throw error
    }

    if (!entry) continue

    try {
      return { count, real: realPath(prefix) }
    } catch (error) {
      if (brokenCodes.has(errorCode(error) ?? '') && entry.isSymbolicLink())
        return { count }

      throw error
    }
  }

  return undefined
}

// The native call reads ".." as POSIX does, while the JavaScript one
// collapses it as text first. Windows reads ".." as text, and its native
// call can spell short names differently from the rest of Atlas.
function realPath(parts: string[]): string {
  // A lone first part names the root, such as "" for "/" or "C:" for "C:\".
  const path = parts.length === 1 ? `${parts[0]}${sep}` : parts.join(sep)

  return process.platform !== 'win32' && parts.includes('..')
    ? realpathSync.native(path)
    : realpathSync(path)
}

// The path below the deepest folder above it that resolves.
function deepestForm(path: string): string[] {
  for (let base = dirname(path); ; base = dirname(base)) {
    try {
      return [join(physicalPath(base), relative(base, path))]
    } catch (error) {
      if (errorCode(error) === undefined) throw error
      if (dirname(base) === base) return []
    }
  }
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException)?.code
}

function unresolvedMessage(path: string, code: string) {
  const shown = portablePath(path)

  if (code === 'EACCES' || code === 'EPERM')
    return `Atlas cannot resolve skill path ${shown} (${code}). Give Atlas access to every folder along that path, then rerun.`

  if (code === 'ELOOP')
    return `Atlas cannot resolve skill path ${shown} (ELOOP). It leads through more than ${maxLinks} links. Shorten the chain of links, then rerun.`

  return `Atlas cannot resolve skill path ${shown} (${code}). Check each link and folder along that path, then rerun.`
}
