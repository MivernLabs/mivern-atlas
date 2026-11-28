// This file stays above 300 lines until the split right after this change moves the copy decisions out.
import { join, dirname } from 'node:path'
import {
  type PathValue,
  portablePath,
  stat,
  tryPhysicalPath,
  fileIdentity,
} from '../files/index.ts'
import { hosts as registry, skillDirs, coverSkillDirs } from '../hosts/index.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillHost,
  type InstallPath,
  matchingPin,
  installRecords,
} from './state/index.ts'
import { selectionRoot } from './routes.ts'
import { sourceFolder, locateSource } from './sources.ts'
import { syncHosts } from './sync-hosts.ts'
import { copyPin } from './retire.ts'
import {
  type CopyPin,
  checkObsolete,
  matchingMarker,
  localEditsMessage,
  atlasMarker,
} from './ownership.ts'
import {
  deleteAdvice,
  heldSource,
  selectedSources,
  unprovenCopy,
  unprovenReasons,
} from './kept-copy.ts'
import { hostLocations } from './readers.ts'
import { marker } from './resources.ts'
import { type RemovalOwnership } from './transactions.ts'
import {
  type Copy,
  copyCandidates,
  remainingHosts,
  editedCopy,
  removalContext,
} from './remove-candidates.ts'

export type RemoveOptions = {
  scope: SkillScope
  home?: string
  hosts?: SkillHost[]
  dryRun?: boolean
}

// A copy that removal keeps. unmark says that removal also deletes the
// ownership file, whose bytes are the ones Atlas writes. editedMarker says
// that the copy holds an ownership file Atlas did not write in that form, so
// removal leaves it. advice gives the command that deletes the copy by hand.
export type KeptCopy = {
  copy: Copy
  reason: string
  unmark: boolean
  editedMarker?: boolean
  advice?: string
}

export type RemovalPlan = Extract<
  ReturnType<typeof planRemoval>,
  { kind: 'plan' }
>

// Decides which copies of a skill to delete and the skill state afterwards.
// It deletes a copy only when this machine's install record shows that Atlas
// created that folder there, the folder's identity is still the recorded
// one, its ownership file and files match the pin, no remaining host reads
// it and it holds no source folder of a selected skill. It keeps every
// other copy,
// says why and gives the command that deletes it by hand. It refuses a copy
// Atlas created that has local edits.
export function planRemoval(
  root: string,
  scope: PathValue,
  ledger: SkillState,
  name: string,
  options: RemoveOptions,
) {
  const user = options.scope === 'user'

  const { raw, state, active, profile } = removalContext(
    scope,
    ledger,
    root,
    options,
  )

  const selection = Object.hasOwn(state.selections, name)
    ? state.selections[name]
    : undefined

  const recordedPin = Object.hasOwn(state.pins, name)
    ? state.pins[name]
    : undefined

  // A rerun after sync finished an interrupted removal finds nothing left.
  if (!selection && !recordedPin) return { kind: 'absent' as const }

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
        profile,
      }).hosts
    : []

  const { remaining, removed, absent } = remainingHosts(
    name,
    selection,
    current,
    options.hosts,
  )

  if (removed !== undefined && removed.length === 0)
    return { kind: 'unselected' as const, absent, hosts: remaining ?? [] }

  const location = (path: string) => tryPhysicalPath(path) ?? path

  const dirsOf = (ids: readonly SkillHost[] | undefined) =>
    registry
      .filter(({ id }) => ids?.includes(id))
      .flatMap((host) => skillDirs(host, options.scope))

  const keptDirs = new Set(dirsOf(remaining))
  const keptLocations = hostLocations(scope, options.scope, name, remaining)
  const removedLocations = hostLocations(scope, options.scope, name, removed)

  const candidates = copyCandidates({
    scope,
    scopeType: options.scope,
    name,
    paths: recordedPin?.paths ?? [],
    installs: installRecords(state, name) ?? [],
    current,
  })

  const pinFor = (copy: Copy): CopyPin | undefined =>
    pin && copy.recorded ? copyPin(pin, copy.machine ?? copy.recorded) : pin

  const checks = {
    legacySource: raw.pins[name]?.source,
    catalogRoot:
      user && selection ? selectionRoot(scope, selection) : undefined,
  }

  const home = user ? scope : undefined

  // Only this machine's install record can show that Atlas created a copy.
  // The record must say Atlas created it rather than adopted it and name
  // this same folder, and the copy must still match the pin.
  const owned = (copy: Copy) => {
    const expected = pinFor(copy)

    return (
      expected !== undefined &&
      unprovenCopy(copy.machine, fileIdentity(copy.destination)) ===
        undefined &&
      checkObsolete(copy.destination, expected, home, checks)
    )
  }

  // Whether the copy's ownership file holds the bytes Atlas writes. Without a
  // pin, only the form of the file shows that.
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

  // The source folders of the other selected skills, which removal keeps.
  const others = otherSources(scope, user, state, name)

  // A kept copy loses its ownership file when the file holds the bytes Atlas
  // writes, unless Atlas cannot verify the copy at all.
  const keep = (
    copy: Copy,
    reason: string,
    { advise = true, verified = true } = {},
  ): KeptCopy => {
    const unmark = verified && markerOwned(copy)

    return {
      copy,
      reason,
      unmark,
      editedMarker:
        !unmark && stat(join(copy.destination, marker)) !== undefined,
      advice: advise
        ? deleteAdvice(scope, options.scope, copy.destination)
        : undefined,
    }
  }

  // A remaining host that reads the copy but whose covering folder is
  // another one gets its copy there on the next sync, which then retires
  // this one. OpenCode reads .claude/skills and .agents/skills, for example,
  // and takes .agents/skills once Claude goes.
  const covering = coverSkillDirs(remaining ?? [], options.scope)

  const readerReason = (copy: Copy, place: string) => {
    if (covering.includes(copy.dir)) return 'other selected hosts read it'

    const readers = registry.filter(
      ({ id }) =>
        remaining?.includes(id) &&
        hostLocations(scope, options.scope, name, [id]).has(place),
    )

    const target = covering.find((dir) =>
      readers.some((host) => skillDirs(host, options.scope).includes(dir)),
    )

    const moved = target && join(scope.written, target, name)

    // Through a link, the covering folder can be this same folder.
    if (!moved || location(moved) === place)
      return 'other selected hosts read it'

    return `${readers.map((host) => host.name).join(' and ')} ${readers.length > 1 ? 'read' : 'reads'} it until atlas sync moves the copy to ${portablePath(moved)}`
  }

  const copies: Copy[] = []
  const kept: KeptCopy[] = []
  const seen = new Set<string>()

  for (const copy of candidates) {
    const place = location(copy.destination)

    if (!stat(copy.destination) || seen.has(place)) continue

    seen.add(place)

    if (keptLocations.has(place)) {
      if (removedLocations.has(place))
        kept.push({ copy, reason: readerReason(copy, place), unmark: false })

      continue
    }

    const held = heldSource(place, source, others)

    if (held) {
      kept.push(keep(copy, held.reason, { advise: held.advise }))

      continue
    }

    const unproven = unprovenCopy(copy.machine, fileIdentity(copy.destination))

    if (!pin) {
      kept.push(
        unproven === 'adopted'
          ? keep(copy, unprovenReasons.adopted)
          : keep(copy, unverified, { verified: false }),
      )

      continue
    }

    if (unproven) {
      kept.push(keep(copy, unprovenReasons[unproven]))
      continue
    }

    if (owned(copy)) {
      copies.push(copy)
      continue
    }

    if (editedCopy(copy.destination, user))
      throw new Error(localEditsMessage(copy.destination, 'removing the skill'))

    kept.push(keep(copy, unverified, { verified: false }))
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
      : `Removed ${removed!.join(', ')} from skill ${name}. It stays selected for ${remaining.join(', ')}.`

  return {
    kind: 'plan' as const,
    state: { selections, pins, installs, lockRoutes },
    copies,
    kept,
    absent,
    summary,
    owned,
    markerOwned,
    ownership,
    others,
  }
}

// The source folders of the skills the scope selects other than name.
export function otherSources(
  scope: PathValue,
  user: boolean,
  state: {
    selections: Record<string, unknown>
    pins: Record<string, { source: string }>
  },
  name: string,
): Set<string> {
  const selections = { ...state.selections }
  delete selections[name]

  return selectedSources(scope, user, state.pins, selections)
}

const unverified = 'Atlas could not verify its ownership'
