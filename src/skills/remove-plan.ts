import { join, dirname } from 'node:path'
import {
  type PathValue,
  portablePath,
  stat,
  tryPhysicalPath,
  inside,
} from '../files/index.ts'
import {
  detectHosts,
  hosts as registry,
  skillDirs,
  coverSkillDirs,
} from '../hosts/index.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillHost,
  type SkillSelection,
  type InstallPath,
  matchingPin,
  installRecords,
  migrateSkillState,
} from './state/index.ts'
import {
  type SkillRoute,
  decodeRoute,
  skillRoute,
  selectionRoot,
} from './routes.ts'
import { personalManifest, sourceFolder, locateSource } from './sources.ts'
import { syncHosts } from './sync-hosts.ts'
import {
  type CopyPin,
  checkObsolete,
  matchingMarker,
  copyPin,
} from './retire.ts'
import { hasLocalEdits, localEditsMessage } from './ownership.ts'
import { UnsupportedSkillResource } from './resources.ts'

export type RemoveOptions = {
  scope: SkillScope
  home?: string
  hosts?: SkillHost[]
  dryRun?: boolean
}

type Copy = SkillRoute & { dir: string; recorded?: InstallPath }

// A copy that removal keeps, and whether it also removes the ownership file
// Atlas added to it.
export type KeptCopy = { copy: Copy; reason: string; unmark: boolean }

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

  const candidates = copyCandidates(
    scope,
    options.scope,
    name,
    recordedPin?.paths ?? [],
    current,
  )

  const pinFor = (copy: Copy): CopyPin | undefined =>
    pin && copy.recorded ? copyPin(pin, copy.recorded) : pin

  const checks = {
    legacySource: raw.pins[name]?.source,
    catalogRoot:
      user && selection ? selectionRoot(scope, selection) : undefined,
  }

  const home = user ? scope : undefined

  const owned = (copy: Copy) => {
    const expected = pinFor(copy)

    return (
      expected !== undefined &&
      checkObsolete(copy.destination, expected, home, checks)
    )
  }

  const markerOwned = (copy: Copy) => {
    const expected = pinFor(copy)

    return (
      expected !== undefined &&
      matchingMarker(copy.destination, expected, home, checks)
    )
  }

  const source =
    pin &&
    sourceFolder(pin.source, (route) => locateSource(root, scope, user, route))

  const copies: Copy[] = []
  const kept: KeptCopy[] = []
  const messages: string[] = []
  const seen = new Set<string>()

  for (const copy of candidates) {
    const place = location(copy.destination)

    if (!stat(copy.destination) || seen.has(place)) continue

    seen.add(place)

    if (keptLocations.has(place)) {
      if (removedLocations.has(place))
        messages.push(
          `Kept skill copy at ${portablePath(copy.destination)} because other selected hosts read it.`,
        )

      continue
    }

    if (!pin) {
      messages.push(unverifiedMessage(copy))
      continue
    }

    const reason = keepReason(copy, source && location(source), place)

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

  if (remaining === undefined) {
    delete selections[name]
    delete pins[name]
  } else {
    selections[name] = {
      ...selection!,
      hosts: [...remaining].sort(),
      ...(user ? { fixedHosts: true as const } : {}),
    }

    pins[name] = {
      ...pin!,
      paths: pin!.paths?.filter(({ requested }) =>
        keptDirs.has(dirname(requested)),
      ),
    }
  }

  const summary =
    remaining === undefined
      ? `Removed skill ${name} from its selection and lock.`
      : `Removed ${options.hosts!.join(', ')} from skill ${name}. It stays selected for ${remaining.join(', ')}.`

  return {
    state: { selections, pins },
    copies,
    kept,
    messages,
    summary,
    owned,
    markerOwned,
  }
}

function unverifiedMessage(copy: Copy): string {
  return `Left skill copy at ${portablePath(copy.destination)} because Atlas could not verify its ownership.`
}

// Why removal keeps a copy that matches the pin, if it does. Atlas never
// deletes the folder the skill is read from. A folder that had no Atlas
// ownership file when Atlas adopted it belongs to the user. Records from older
// versions did not say, so those copies stay too.
function keepReason(
  copy: Copy,
  source: string | undefined,
  place: string,
): string | undefined {
  if (source !== undefined && inside(place, source))
    return "it is the skill's source folder"

  const { recorded } = copy

  if (!recorded?.adopted || recorded.markedBeforeAdoption === true) return

  return recorded.markedBeforeAdoption === false
    ? 'it existed before Atlas adopted it'
    : 'an older Atlas version adopted it without recording whether Atlas created it'
}

// The hosts that keep the selection, or undefined when the whole skill goes.
// Explicit personal hosts and project hosts are recorded in the selection. A
// personal selection without them follows the active hosts.
function remainingHosts(
  name: string,
  selection: SkillSelection | undefined,
  current: SkillHost[],
  removed: SkillHost[] | undefined,
): SkillHost[] | undefined {
  if (removed === undefined) return undefined

  if (!selection)
    throw new Error(
      `Skill "${name}" has no selection. Run the command without --host to remove its records.`,
    )

  const base =
    selection.fixedHosts || selection.hosts.length > 0
      ? selection.hosts
      : current

  const unknown = removed.filter((host) => !base.includes(host))

  if (unknown.length > 0)
    throw new Error(
      `Skill "${name}" is not selected for ${unknown.join(', ')}. Its hosts are ${base.join(', ') || 'none'}.`,
    )

  const remaining = base.filter((host) => !removed.includes(host))

  return remaining.length === 0 ? undefined : remaining
}

// The recorded copies and the copies sync would install now, by destination.
// The first record for a destination wins.
function copyCandidates(
  scope: PathValue,
  scopeType: SkillScope,
  name: string,
  paths: InstallPath[],
  current: SkillHost[],
): Copy[] {
  const copies = new Map<string, Copy>()

  for (const path of paths) {
    const route = decodeRoute(scope, scopeType, name, path)

    if (!copies.has(route.destination))
      copies.set(route.destination, {
        ...route,
        dir: dirname(path.requested),
        recorded: path,
      })
  }

  for (const dir of coverSkillDirs(current, scopeType)) {
    const route = skillRoute(scope, scopeType, join(scope.written, dir, name))

    if (!copies.has(route.destination))
      copies.set(route.destination, { ...route, dir })
  }

  return [...copies.values()]
}

// Sync refuses an edited Atlas copy, and removal refuses it with the same advice.
function editedCopy(destination: string, user: boolean): boolean {
  try {
    return hasLocalEdits(destination, user)
  } catch (error) {
    if (
      error instanceof UnsupportedSkillResource ||
      error instanceof SyntaxError
    )
      return false

    throw error
  }
}
