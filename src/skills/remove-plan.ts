import { join, dirname } from 'node:path'
import {
  type PathValue,
  portablePath,
  stat,
  tryPhysicalPath,
  inside,
  fileIdentity,
} from '../files/index.ts'
import { detectHosts, hosts as registry, skillDirs } from '../hosts/index.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillHost,
  type InstallPath,
  matchingPin,
  installRecords,
  lockedRoutes,
  migrateSkillState,
} from './state/index.ts'
import { selectionRoot, decodeRoute } from './routes.ts'
import { personalManifest, sourceFolder, locateSource } from './sources.ts'
import { syncHosts } from './sync-hosts.ts'
import {
  type CopyPin,
  checkObsolete,
  matchingMarker,
  copyPin,
} from './retire.ts'
import { localEditsMessage, markedAdopted, atlasMarker } from './ownership.ts'
import { type RemovalOwnership } from './transactions.ts'
import {
  type Copy,
  copyCandidates,
  remainingHosts,
  editedCopy,
} from './remove-candidates.ts'

export type RemoveOptions = {
  scope: SkillScope
  home?: string
  hosts?: SkillHost[]
  dryRun?: boolean
}

// A copy that removal keeps, and whether it also removes the ownership file
// Atlas added to it, or adds the origin field to that file.
export type KeptCopy = {
  copy: Copy
  reason: string
  unmark: boolean
  relabel?: boolean
}

export type RemovalPlan = ReturnType<typeof planRemoval>

// Decides which copies of a skill to delete and the skill state afterwards.
// It deletes only copies whose ownership file and files match the pin, and
// refuses a managed copy with local edits. It keeps a copy that another
// selected host reads, the skill's own source folder, and a folder Atlas
// adopted rather than created.
export function planRemoval(
  root: string,
  scope: PathValue,
  ledger: SkillState,
  name: string,
  options: RemoveOptions,
) {
  const user = options.scope === 'user'
  const raw = ledger.read()
  const manifest = user ? personalManifest(scope) : undefined

  const active = user
    ? (manifest?.hosts ??
      detectHosts(scope.written, process.env.PATH ?? '', root, options.home))
    : undefined

  const state = migrateSkillState(
    raw,
    user ? scope : undefined,
    manifest !== undefined,
  )

  const selection = Object.hasOwn(state.selections, name)
    ? state.selections[name]
    : undefined

  const recordedPin = Object.hasOwn(state.pins, name)
    ? state.pins[name]
    : undefined

  if (!selection && !recordedPin)
    throw new Error(
      `Skill "${name}" is not installed in this ${user ? 'profile' : 'project'}.`,
    )

  // Without a lock entry for this selection, nothing proves which copies
  // Atlas published, so removal keeps them all.
  const pin = selection ? matchingPin(state, name, selection) : recordedPin

  if (!pin && options.hosts)
    throw new Error(
      `Skill "${name}" has a missing or stale lock entry. Run atlas skill remove ${name} without --host to remove its selection and lock entry.`,
    )

  const current = selection
    ? syncHosts({
        name,
        selection,
        installs: installRecords(state, name),
        active,
        profile: manifest !== undefined,
      }).hosts
    : []

  const remaining = remainingHosts(name, selection, current, options.hosts)

  // Host folders can be links to one another, so copies compare by the
  // physical location they occupy.
  const location = (path: string) => tryPhysicalPath(path) ?? path

  const dirsOf = (ids: readonly SkillHost[] | undefined) =>
    registry
      .filter(({ id }) => ids?.includes(id))
      .flatMap((host) => skillDirs(host, options.scope))

  const locationsOf = (ids: readonly SkillHost[] | undefined) =>
    new Set(dirsOf(ids).map((dir) => location(join(scope.written, dir, name))))

  const keptDirs = new Set(dirsOf(remaining))
  const keptLocations = locationsOf(remaining)
  const removedLocations = locationsOf(options.hosts)

  const candidates = copyCandidates({
    scope,
    scopeType: options.scope,
    name,
    paths: recordedPin?.paths ?? [],
    installs: installRecords(state, name) ?? [],
    current,
  })

  const pinFor = (copy: Copy): CopyPin | undefined =>
    pin && copy.recorded ? copyPin(pin, copy.recorded) : pin

  const checks = {
    legacySource: raw.pins[name]?.source,
    catalogRoot:
      user && selection ? selectionRoot(scope, selection) : undefined,
  }

  const home = user ? scope : undefined

  // The marker says whether Atlas adopted a copy. A marker from Atlas 0.2.0
  // has no origin field, so this machine's record decides.
  const adopted = (copy: Copy) =>
    markedAdopted(copy.destination, user) || copy.machine?.adopted === true

  const routes = lockedRoutes(state, name)

  // Atlas 0.2.0 and later list every route they install in the lock. Older
  // versions omitted the routes of copies they adopted.
  const listed = (copy: Copy) =>
    routes === undefined ||
    routes.some(
      (path) =>
        decodeRoute(scope, options.scope, name, path).destination ===
        copy.destination,
    )

  // Atlas created a copy when its marker names this pin without an origin
  // field and its files match. Where this machine recorded the folder, the
  // record must name this same folder. A copy without such a record, as in a
  // fresh clone, counts as created when the lock lists its route.
  const owned = (copy: Copy) => {
    const expected = pinFor(copy)
    const recorded = copy.machine?.identity

    return (
      expected !== undefined &&
      !adopted(copy) &&
      (recorded === undefined
        ? listed(copy)
        : recorded === fileIdentity(copy.destination)) &&
      checkObsolete(copy.destination, expected, home, checks)
    )
  }

  // Without a pin, only the form of the file shows that Atlas wrote it.
  const markerOwned = (copy: Copy) => {
    const expected = pinFor(copy)

    return expected === undefined
      ? atlasMarker(copy.destination, user)
      : matchingMarker(copy.destination, expected, home, checks)
  }

  const ownership = (copy: Copy): RemovalOwnership => {
    const { source, revision, sha256 } = pinFor(copy)!

    return { source, revision, sha256, ...checks }
  }

  const source =
    pin &&
    sourceFolder(pin.source, (route) => locateSource(root, scope, user, route))

  // The folders this machine's records say Atlas adopted, by location.
  const adoptedPlaces = new Set(
    candidates
      .filter((copy) => copy.machine?.adopted && stat(copy.destination))
      .map((copy) => location(copy.destination)),
  )

  const copies: Copy[] = []
  const kept: KeptCopy[] = []
  const messages: string[] = []
  const seen = new Set<string>()

  for (const copy of candidates) {
    const place = location(copy.destination)

    if (!stat(copy.destination) || seen.has(place)) continue

    seen.add(place)

    if (keptLocations.has(place)) {
      if (!removedLocations.has(place)) continue

      // The records of the removed hosts go, so the marker must say that
      // Atlas adopted the folder.
      const relabel =
        adoptedPlaces.has(place) &&
        !markedAdopted(copy.destination, user) &&
        markerOwned(copy)

      kept.push({
        copy,
        reason: 'other selected hosts read it',
        unmark: false,
        relabel,
      })

      continue
    }

    if (!pin) {
      if (adopted(copy) && markerOwned(copy))
        kept.push({ copy, reason: adoptedReason, unmark: true })
      else messages.push(unverifiedMessage(copy))

      continue
    }

    const reason = keepReason(adopted(copy), source && location(source), place)

    if (reason) {
      kept.push({ copy, reason, unmark: markerOwned(copy) })
      continue
    }

    if (owned(copy)) {
      copies.push(copy)
      continue
    }

    if (editedCopy(copy.destination, user))
      throw new Error(localEditsMessage(copy.destination, 'removing the skill'))

    messages.push(unverifiedMessage(copy))
  }

  const selections = { ...state.selections }
  const pins = { ...state.pins }
  const installs = { ...state.installs }
  const lockRoutes = { ...state.lockRoutes }

  if (remaining === undefined) {
    for (const map of [selections, pins, installs, lockRoutes]) delete map[name]
  } else {
    const keptRoute = ({ requested }: InstallPath) =>
      keptDirs.has(dirname(requested))

    selections[name] = {
      ...selection!,
      hosts: [...remaining].sort(),
      ...(user ? { fixedHosts: true as const } : {}),
    }

    pins[name] = { ...pin!, paths: pin!.paths?.filter(keptRoute) }

    for (const map of [installs, lockRoutes])
      if (Object.hasOwn(map, name)) map[name] = map[name]!.filter(keptRoute)
  }

  const summary =
    remaining === undefined
      ? `Removed skill ${name} from its selection and lock.`
      : `Removed ${options.hosts!.join(', ')} from skill ${name}. It stays selected for ${remaining.join(', ')}.`

  return {
    state: { selections, pins, installs, lockRoutes },
    copies,
    kept,
    messages,
    summary,
    owned,
    markerOwned,
    ownership,
  }
}

const adoptedReason = 'it existed before Atlas adopted it'

function unverifiedMessage(copy: Copy): string {
  return `Left skill copy at ${portablePath(copy.destination)} because Atlas could not verify its ownership.`
}

// Why removal keeps a copy that matches the pin, if it does. Atlas never
// deletes the folder the skill is read from or a folder that contains it, and
// never a folder it adopted.
function keepReason(
  adopted: boolean,
  source: string | undefined,
  place: string,
): string | undefined {
  if (source !== undefined && inside(place, source))
    return "it is the skill's source folder"

  if (adopted) return adoptedReason
}
