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
} from 'node:path'
import {
  physicalPath,
  portablePath,
  UnsafeDestination,
  windowsSpelling,
  WindowsPathError,
} from '../files/index.ts'
import {
  linkFolderOnDisk,
  windowsLinkPath,
  windowsLinkAliases,
} from './windows-link-path.ts'

// The spellings of a protected skill path that guidance must not reach: the
// path as recorded and as it resolves through today's links.

// A link whose target is missing, a loop, or a file in place of a folder.
// Recovery leaves such a link alone, so it does not stop a guidance write.
const brokenCodes = new Set(['ENOENT', 'ELOOP', 'ENOTDIR'])

export function isBrokenPathCode(code: string | undefined): boolean {
  return code !== undefined && brokenCodes.has(code)
}

export const maxLinks = 40

// A path that Atlas cannot resolve for another reason, such as a folder it
// may not search, may lead into a copy, so it stops the write instead of
// counting as no path.
export function pathForms(path: string): string[] {
  try {
    return withWindowsSpelling(resolvedForms(path))
  } catch (error) {
    const code = errorCode(error)

    // A Windows error already names the path and its own next step.
    if (code === undefined || error instanceof WindowsPathError) throw error

    throw new UnsafeDestination(unresolvedMessage(path, code), { cause: error })
  }
}

// Optional alias lookups leave path failures to the recorded route checks.
export function tryPhysicalAlias(path: string): string | undefined {
  try {
    return physicalPath(path)
  } catch (error) {
    if (errorCode(error) === undefined) throw error

    return undefined
  }
}

export function physicalIfReadable(path: string): string {
  return tryPhysicalAlias(path) ?? path
}

// The recorded form and the forms of the deepest folder above the path that
// resolves, for a path whose own resolution may fail for any reason.
export function fallbackForms(path: string): string[] {
  let base = path

  for (;;) {
    try {
      const below = relative(base, path)

      const forms = resolvedForms(base).map((form) => join(form, below))

      return withWindowsSpelling([path, ...forms], { strict: false })
    } catch (error) {
      if (errorCode(error) === undefined) throw error
      if (dirname(base) === base) return [path]

      base = dirname(base)
    }
  }
}

// On Windows, each form also appears in Windows's own spelling, which
// planned destinations use too. A form that cannot be read there stops the
// write, except for a journal that recovery only drops, whose forms keep
// what they have.
function withWindowsSpelling(
  forms: string[],
  { strict = true }: { strict?: boolean } = {},
): string[] {
  if (process.platform !== 'win32') return [...new Set(forms)]

  const spelled = forms.flatMap((form) => {
    try {
      return [windowsSpelling(form)]
    } catch (error) {
      if (strict || errorCode(error) === undefined) throw error

      return []
    }
  })

  return [...new Set([...forms, ...spelled])]
}

function resolvedForms(path: string, followed = new Set<string>()): string[] {
  let physical: string

  try {
    physical = physicalPath(path)
  } catch (error) {
    if (!isBrokenPathCode(errorCode(error))) throw error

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
  const text = readlinkSync(link)
  const target = linkTarget(folder, text)

  for (const alias of windowsAliases(folder, text))
    forms.push(join(alias, rest))

  // A target that names no single path keeps only the link, as a loop does.
  if (target === undefined) return forms

  return [...forms, ...resolvedForms(join(target, rest), followed)]
}

// On Windows, a link target also keeps the other spellings Windows may use:
// a rooted target on the link folder's own drive letter, and a relative
// target read from the folder's native real path.
function windowsAliases(folder: string, text: string): string[] {
  return process.platform === 'win32'
    ? windowsLinkAliases(text, linkFolderOnDisk(folder))
    : []
}

// The first link along the path that Atlas cannot follow to an entry.
export function brokenLink(path: string): string | undefined {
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
      if (isBrokenPathCode(errorCode(error))) return current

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
export function linkTarget(folder: string, text: string): string | undefined {
  const parts = targetParts(folder, text)

  if (parts === undefined) return undefined

  const found = existingPart(parts)
  const rest = found === undefined ? parts : parts.slice(found.count)

  if (rest.includes('..')) return undefined
  if (found === undefined) return resolve(parts.join(sep))
  if (found.real !== undefined) return join(found.real, ...rest)

  const parent = realPath(parts.slice(0, found.count - 1))

  return join(parent, parts[found.count - 1]!, ...rest)
}

function targetParts(folder: string, text: string): string[] | undefined {
  if (process.platform !== 'win32')
    return (isAbsolute(text) ? text : `${folder}/${text}`).split('/')

  return windowsLinkPath(text, linkFolderOnDisk(folder))?.split(/[\\/]/)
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
      if (isBrokenPathCode(errorCode(error))) continue

      throw error
    }

    if (!entry) continue

    try {
      return { count, real: realPath(prefix) }
    } catch (error) {
      if (isBrokenPathCode(errorCode(error)) && entry.isSymbolicLink())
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

export function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException)?.code
}

// The message for a skill path that Atlas cannot resolve, by the code of
// the failure. Recovery gives the same message for a removal's route.
export function unresolvedMessage(path: string, code: string) {
  const shown = portablePath(path)

  if (code === 'EACCES' || code === 'EPERM')
    return `Atlas cannot resolve skill path ${shown} (${code}). Give Atlas access to every folder along that path, then rerun.`

  if (code === 'ELOOP')
    return `Atlas cannot resolve skill path ${shown} (ELOOP). It leads through more than ${maxLinks} links. Shorten the chain of links, then rerun.`

  return `Atlas cannot resolve skill path ${shown} (${code}). Check each link and folder along that path, then rerun.`
}
