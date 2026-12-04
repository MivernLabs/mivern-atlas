import { basename, dirname, join } from 'node:path'
import { fileIdentity, inside, stat, tryPhysicalPath } from '../files/index.ts'
import { errorCode } from './link-walk.ts'
import { walkRouteLinks } from './route-links.ts'

export type UnpinnedRegion = {
  folder: string
  exact?: true
  unresolved?: true
  older?: string
}

// The source folders of the skills a scope selects or a command loads.
// Each known folder is stored once as a key of the backing map, mapped to the
// names of the skills that use it. A catalog region can overlap a copy in
// either direction. An exact region names a local source folder, which the
// copy must hold or route through. Older is the source named by a stale pin.
export class SourceFolders {
  private readonly folders = new Map<string, Set<string>>()

  readonly regions = new Map<string, UnpinnedRegion>()

  get size(): number {
    return this.folders.size
  }

  add(folder: string, name?: string): this {
    let owners = this.folders.get(folder)

    if (owners === undefined) {
      owners = new Set()
      this.folders.set(folder, owners)
    }

    if (name !== undefined) owners.add(name)

    return this
  }

  // Records the source folder that a command loaded for the skill name.
  found(name: string, folder: string | undefined): void {
    this.regions.delete(name)

    if (folder !== undefined) this.add(folder, name)
  }

  knownEntries(): IterableIterator<[string, ReadonlySet<string>]> {
    return this.folders.entries()
  }
}

type PlaceTarget =
  | { kind: 'link'; canonical: string; identity: string | undefined }
  | { kind: 'folder'; physical: string }

function classifyPlace(place: string): PlaceTarget {
  let entry: ReturnType<typeof stat>

  try {
    entry = stat(place)
  } catch (error) {
    if (errorCode(error) === undefined) throw error
  }

  if (entry?.isSymbolicLink()) {
    const parent = tryPhysicalPath(dirname(place)) ?? dirname(place)

    return {
      kind: 'link',
      canonical: join(parent, basename(place)),
      identity: tryIdentity(place),
    }
  }

  return { kind: 'folder', physical: tryPhysicalPath(place) ?? place }
}

function tryIdentity(path: string): string | undefined {
  try {
    return fileIdentity(path)
  } catch (error) {
    if (errorCode(error) === undefined) throw error

    return undefined
  }
}

function matchesLink(
  candidate: string,
  target: Extract<PlaceTarget, { kind: 'link' }>,
): boolean {
  return (
    candidate === target.canonical ||
    (target.identity !== undefined &&
      tryIdentity(candidate) === target.identity)
  )
}

export type SourceBreak = 'definite' | 'uncertain'

// Whether deleting the entry at place would delete the source at route or cut
// its recorded route. Deleting a link removes only that link, so an
// independent link to the same target does not break route. Deleting a folder
// removes every entry inside it, including links, folders and files blocking
// a route that may reach a staged source once restored. An unresolved walk
// fails safe as uncertain and withholds the delete command. A proven cycle
// reaches nothing and returns undefined.
export function deleteBreaksSource(
  place: string,
  route: string,
): SourceBreak | undefined {
  const walk = walkRouteLinks(route)

  if (walk.cycle) return undefined
  if (walk.unresolved) return 'uncertain'

  const target = classifyPlace(place)

  if (target.kind === 'link') {
    return walk.links.some((link) => matchesLink(link, target))
      ? 'definite'
      : undefined
  }

  const breaks =
    (walk.target !== undefined && inside(target.physical, walk.target)) ||
    (walk.blockedAt !== undefined && inside(target.physical, walk.blockedAt)) ||
    walk.links.some((link) => inside(target.physical, link)) ||
    walk.directories.some((dir) => inside(target.physical, dir))

  return breaks ? 'definite' : undefined
}

// Whether deleting the entry at place could delete or cut the route to a
// source in an unpinned region. A non-exact catalog region can also contain
// place itself when place sits inside that catalog folder.
export function deleteBreaksRegion(
  place: string,
  region: Pick<UnpinnedRegion, 'folder' | 'exact' | 'unresolved'>,
): boolean {
  if (region.unresolved) return true

  const walk = walkRouteLinks(region.folder)

  if (walk.cycle) return false
  if (walk.unresolved) return true

  const target = classifyPlace(place)

  if (target.kind === 'link') {
    return (
      walk.links.some((link) => matchesLink(link, target)) ||
      (!region.exact &&
        walk.target !== undefined &&
        inside(walk.target, target.canonical))
    )
  }

  return (
    (walk.target !== undefined && inside(target.physical, walk.target)) ||
    (walk.blockedAt !== undefined && inside(target.physical, walk.blockedAt)) ||
    walk.links.some((link) => inside(target.physical, link)) ||
    walk.directories.some((dir) => inside(target.physical, dir)) ||
    (!region.exact &&
      walk.target !== undefined &&
      inside(walk.target, target.physical))
  )
}

export type KnownSourceMatch = {
  definite: boolean
  skills: string[]
  uncertainSkills: string[]
}

// Find every selected skill whose known source or recorded route would break
// if place were deleted. Separates definite matches from unresolved walks so
// messages name definite skills with "holds" and uncertain ones with "may
// hold". Returns undefined when none would break.
export function knownSourceAt(
  place: string,
  sources: SourceFolders,
): KnownSourceMatch | undefined {
  if (sources.size === 0) return undefined

  const definiteNames = new Set<string>()
  const uncertainNames = new Set<string>()
  let definite = false
  let uncertain = false

  for (const [folder, owners] of sources.knownEntries()) {
    const impact = deleteBreaksSource(place, folder)

    if (impact === undefined) continue

    if (impact === 'definite') {
      definite = true

      for (const name of owners) definiteNames.add(name)
    } else {
      uncertain = true

      for (const name of owners) uncertainNames.add(name)
    }
  }

  if (!definite && !uncertain) return undefined

  for (const name of definiteNames) uncertainNames.delete(name)

  return {
    definite,
    skills: [...definiteNames],
    uncertainSkills: [...uncertainNames],
  }
}

export function namedSkills(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`)
  const last = quoted.pop()

  return quoted.length === 0 ? (last ?? '') : `${quoted.join(', ')} and ${last}`
}

function holdClause(
  verb: 'holds' | 'may hold',
  names: readonly string[],
): string {
  if (names.length === 0) {
    return `${verb} the source of another selected skill`
  }

  const skills = names.length === 1 ? 'skill' : 'skills'

  return `${verb} the source of the selected ${skills} ${namedSkills(names)}`
}

export function sourceHoldText(
  names: readonly string[],
  options: {
    uncertain?: boolean
    uncertainSkills?: readonly string[]
    oldCopy?: boolean
  } = {},
): string {
  const subject = options.oldCopy ? 'The old copy' : 'This folder'

  const leave = options.oldCopy
    ? 'Leave the old copy in place.'
    : 'Leave it in place.'

  if (options.uncertain) {
    return `${subject} ${holdClause('may hold', names)}. ${leave}`
  }

  const uncertain = options.uncertainSkills ?? []
  const definite = `${subject} ${holdClause('holds', names)}.`

  if (uncertain.length === 0) return `${definite} ${leave}`

  return `${definite} It ${holdClause('may hold', uncertain)}. ${leave}`
}

export function knownSourceHoldText(
  match: KnownSourceMatch,
  options: { oldCopy?: boolean } = {},
): string {
  if (!match.definite) {
    return sourceHoldText(match.uncertainSkills, {
      uncertain: true,
      oldCopy: options.oldCopy,
    })
  }

  return sourceHoldText(match.skills, {
    uncertainSkills: match.uncertainSkills,
    oldCopy: options.oldCopy,
  })
}
