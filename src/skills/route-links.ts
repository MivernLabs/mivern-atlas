import { lstatSync, readlinkSync } from 'node:fs'
import { dirname, isAbsolute, join, parse, relative, sep } from 'node:path'
import { physicalPath } from '../files/index.ts'
import { errorCode, maxLinks } from './link-walk.ts'
import { linkFolderOnDisk, windowsLinkPath } from './windows-link-path.ts'

export type RouteLinkWalk = {
  links: string[]
  directories: string[]
  target?: string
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

  const links = new Set<string>()
  const directories = new Set<string>()
  const visits = new Map<string, { size: number; floor: number }[]>()
  const open: { size: number; floor: number }[] = []
  let hops = 0

  const result = (
    state: Pick<RouteLinkWalk, 'target' | 'cycle' | 'unresolved'>,
  ): RouteLinkWalk => ({
    links: [...links],
    directories: [...directories],
    ...state,
  })

  while (remaining.length > 0) {
    const part = remaining.shift()!

    for (const visit of open) {
      visit.floor = Math.min(visit.floor, remaining.length)
    }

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
      if (errorCode(error) === 'ENOTDIR') {
        return result({ cycle: false, unresolved: false })
      }

      return result({ cycle: false, unresolved: true })
    }

    if (!entry) {
      if (process.platform !== 'win32' && remaining.includes('..')) {
        return result({ cycle: false, unresolved: true })
      }

      return result({
        target: join(tryPhysical(current), part, ...remaining),
        cycle: false,
        unresolved: false,
      })
    }

    if (!entry.isSymbolicLink()) {
      if (!entry.isDirectory() && remaining.length > 0) {
        return result({ cycle: false, unresolved: false })
      }

      if (entry.isDirectory()) {
        directories.add(tryPhysical(candidate))
      }

      current = candidate
      continue
    }

    const folder = tryPhysical(current)
    const canonical = join(folder, part)
    const priorVisits = visits.get(canonical)

    // Revisit is a cycle only when the walk never consumed any segment past
    // the stack depth recorded at the earlier visit.
    if (priorVisits?.some((prior) => prior.floor >= prior.size)) {
      return result({ cycle: true, unresolved: false })
    }

    if (hops >= maxLinks) {
      return result({ cycle: false, unresolved: true })
    }

    const snapshot = { size: remaining.length, floor: remaining.length }
    open.push(snapshot)

    if (priorVisits) {
      priorVisits.push(snapshot)
    } else {
      visits.set(canonical, [snapshot])
    }

    links.add(canonical)
    hops++

    let text: string

    try {
      text = readlinkSync(candidate)
    } catch {
      return result({ cycle: false, unresolved: true })
    }

    const expanded = expandLinkSegments(folder, text)

    if (expanded === undefined) {
      return result({ cycle: false, unresolved: true })
    }

    current = expanded.root
    remaining.unshift(...expanded.parts)
  }

  return result({
    target: tryPhysical(current),
    cycle: false,
    unresolved: false,
  })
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
