import { lstatSync } from 'node:fs'
import { dirname, isAbsolute, join, parse, relative, sep } from 'node:path'
import { physicalPath } from '../files/index.ts'
import { errorCode, walkLinks } from './link-walk.ts'
import { linkFolderOnDisk, windowsLinkPath } from './windows-link-path.ts'

export type RouteLinkWalk = {
  links: string[]
  directories: string[]
  target?: string
  blockedAt?: string
  cycle: boolean
  unresolved: boolean
}

// Walk path segment by segment from its root, expanding every symbolic link
// without collapsing targets through realpath so links inside targets stay
// visible. Records every canonical link traversed and every physical directory
// entered or climbed out of, and distinguishes a proven cycle (including a
// growing loop) from an unresolved walk.
export function walkRouteLinks(path: string): RouteLinkWalk {
  const parsed = parse(path)
  let current = parsed.root

  const remaining = relative(parsed.root, path)
    .split(sep)
    .filter((part) => part !== '' && part !== '.')

  const directories = new Set<string>()
  let target: string | undefined
  let blockedAt: string | undefined
  let unresolved = false

  const walk = walkLinks({
    next(consumeTo) {
      while (remaining.length > 0) {
        const part = remaining.shift()!
        consumeTo(remaining.length)

        if (part === '..') {
          directories.add(tryPhysical(current))
          current = dirname(current)
          continue
        }

        const candidate = join(current, part)
        let entry

        try {
          entry = lstatSync(candidate, { throwIfNoEntry: false })
        } catch (error) {
          unresolved = errorCode(error) !== 'ENOTDIR'

          return undefined
        }

        if (!entry) {
          if (process.platform !== 'win32' && remaining.includes('..')) {
            unresolved = true
          } else {
            target = join(tryPhysical(current), part, ...remaining)
          }

          return undefined
        }

        if (entry.isSymbolicLink()) {
          const folder = tryPhysical(current)

          return {
            path: candidate,
            canonical: join(folder, part),
            remaining: remaining.length,
            folder,
          }
        }

        if (entry.isDirectory()) {
          directories.add(tryPhysical(candidate))
        } else if (remaining.length > 0) {
          blockedAt = tryPhysical(candidate)

          return undefined
        }

        current = candidate
      }

      target = tryPhysical(current)

      return undefined
    },
    follow({ folder }, text) {
      const expanded = expandLinkSegments(folder, text)

      if (expanded === undefined) {
        unresolved = true

        return false
      }

      current = expanded.root
      remaining.unshift(...expanded.parts)

      return true
    },
  })

  return {
    links: walk.links,
    directories: [...directories],
    ...(target === undefined ? {} : { target }),
    ...(blockedAt === undefined ? {} : { blockedAt }),
    cycle: walk.kind === 'cycle',
    unresolved: unresolved || (walk.kind !== 'end' && walk.kind !== 'cycle'),
  }
}

function tryPhysical(path: string): string {
  try {
    return physicalPath(path)
  } catch {
    return path
  }
}

function expandLinkSegments(
  folder: string,
  text: string,
): { root: string; parts: string[] } | undefined {
  if (process.platform !== 'win32') {
    const parts = text.split('/').filter((part) => part !== '' && part !== '.')

    return { root: isAbsolute(text) ? '/' : folder, parts }
  }

  let target: string | undefined

  try {
    target = windowsLinkPath(text, linkFolderOnDisk(folder))
  } catch {
    return undefined
  }

  if (target === undefined) return undefined

  const parsed = parse(target)

  return {
    root: parsed.root,
    parts: relative(parsed.root, target)
      .split(sep)
      .filter((part) => part !== '' && part !== '.'),
  }
}
