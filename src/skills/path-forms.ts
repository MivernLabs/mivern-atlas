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

  return [
    ...forms,
    ...resolvedForms(join(linkTarget(folder, link), rest), followed),
  ]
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

// Where a link leads. A ".." in the target climbs the folder a link above it
// leads to, as the system reads it, so the longest part of the target that
// exists resolves through the system before the rest joins it.
function linkTarget(folder: string, link: string): string {
  const windows = process.platform === 'win32'
  const text = readlinkSync(link)
  const target = windows ? text.replace(/^\\(?:\\\?|\?\?)\\/, '') : text
  const raw = isAbsolute(target) ? target : `${folder}${sep}${target}`
  const parts = raw.split(windows ? /[\\/]/ : '/')

  for (let count = parts.length; count > 1; count--) {
    const prefix = parts.slice(0, count).join(sep)

    try {
      if (!lstatSync(prefix, { throwIfNoEntry: false })) continue

      // The native call reads ".." as the system does. The JavaScript one
      // collapses it as text first.
      return join(realpathSync.native(prefix), ...parts.slice(count))
    } catch {
      // The existing part is itself broken, so the caller follows it.
      break
    }
  }

  return resolve(raw)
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
