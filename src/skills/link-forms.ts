import { lstatSync, realpathSync } from 'node:fs'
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
import { physicalPath } from '../files/index.ts'
import {
  linkFolderOnDisk,
  windowsLinkAliases,
  windowsLinkPath,
} from './windows-link-path.ts'
import { errorCode, isBrokenPathCode, walkLinks } from './link-walk.ts'

export type PathFormWalk = {
  forms: string[]
  cycle: boolean
  unresolved: boolean
}

type FormLink = {
  path: string
  canonical: string
  form: string
  folder: string
  rest: string
}

// Keep the recorded and physical spellings. If native resolution stops at a
// broken link, keep its spelling and continue with the forms of its target.
export function resolvedForms(path: string, hops = 0): PathFormWalk {
  const forms: string[] = []
  let current = path
  let cycle = false
  let unresolved = false

  const walk = walkLinks<FormLink>({
    hops,
    next() {
      forms.push(current)
      let physical: string

      try {
        physical = physicalPath(current)
      } catch (error) {
        if (!isBrokenPathCode(errorCode(error))) throw error

        const link = brokenLink(current)

        if (link === undefined) {
          if (errorCode(error) !== 'ENOTDIR') throw error

          // A file stands where the path needs a folder, so nothing exists below it.
          forms.push(...deepestForm(current))

          return undefined
        }

        const rest = relative(link, current)
        const folder = physicalPath(dirname(link))
        const canonical = join(folder, basename(link))
        const form = join(canonical, rest)
        forms.push(form)

        return { path: link, canonical, form, folder, rest }
      }

      if (physical !== current) forms.push(physical)

      return undefined
    },
    follow({ folder, rest }, text, usedHops) {
      const resolved = resolveLinkTarget(folder, text)

      for (const alias of windowsAliases(folder, text)) {
        forms.push(join(alias, rest))
      }

      // A target that names no single path keeps only the link, as a loop does.
      if (resolved.target === undefined) {
        cycle =
          resolved.brokenPrefix !== undefined &&
          hasPrefixCycle(resolved.brokenPrefix, usedHops)

        unresolved = !cycle

        return false
      }

      current = join(resolved.target, rest)

      return true
    },
  })

  if (walk.kind === 'unreadable') throw walk.error

  if (walk.kind === 'limit') {
    throw Object.assign(new Error(`Too many links at ${current}`), {
      code: 'ELOOP',
      overLimit: true,
    })
  }

  return {
    forms,
    cycle: cycle || walk.kind === 'cycle',
    unresolved: unresolved || walk.kind === 'revisit',
  }
}

// A target may try to climb out of a broken prefix. Probe that prefix with
// the remaining hop budget to distinguish a proven cycle from an unknown path.
function hasPrefixCycle(prefix: string, hops: number): boolean {
  try {
    return resolvedForms(prefix, hops).cycle
  } catch {
    return false
  }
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
  return resolveLinkTarget(folder, text).target
}

function resolveLinkTarget(
  folder: string,
  text: string,
): { target: string | undefined; brokenPrefix?: string } {
  const parts = targetParts(folder, text)

  if (parts === undefined) return { target: undefined }

  const found = existingPart(parts)
  const rest = found === undefined ? parts : parts.slice(found.count)

  if (rest.includes('..')) {
    if (found !== undefined && found.real === undefined) {
      const parent = realPath(parts.slice(0, found.count - 1))

      return {
        target: undefined,
        brokenPrefix: join(parent, parts[found.count - 1]!),
      }
    }

    return { target: undefined }
  }

  if (found === undefined) return { target: resolve(parts.join(sep)) }
  if (found.real !== undefined) return { target: join(found.real, ...rest) }

  const parent = realPath(parts.slice(0, found.count - 1))

  return { target: join(parent, parts[found.count - 1]!, ...rest) }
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
