import { join } from 'node:path'
import { type OutputPart } from '../../output/index.ts'
import {
  type PathValue,
  portablePath,
  stat,
  tryPhysicalPath,
  fileIdentity,
} from '../../files/index.ts'
import {
  hosts as registry,
  skillDirs,
  coverSkillDirs,
} from '../../hosts/index.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillHost,
  type SkillPin,
  type SkillSelection,
  type migrateSkillState,
  installRecords,
} from '../state/index.ts'
import { checkCopyFolder } from '../copy-obstruction.ts'
import { selectionRoot } from '../routes.ts'
import { sourceFolder, locateSource } from '../sources.ts'
import { copyPin } from '../retirement/index.ts'
import {
  type CopyPin,
  checkObsolete,
  matchingMarker,
  localEditsMessage,
  pinnedFiles,
  atlasMarker,
} from '../ownership.ts'
import {
  deleteAdvice,
  heldSource,
  selectedSources,
  unprovenCopy,
  unprovenReasons,
} from '../kept-copy.ts'
import { hostLocations } from '../readers.ts'
import { marker } from '../resources.ts'
import { type RemovalOwnership } from '../transactions.ts'
import { type Copy, copyCandidates, editedCopy } from './candidates.ts'

// A copy that removal keeps. unmark says that removal also deletes the
// ownership file, whose bytes are the ones Atlas writes. editedMarker says
// that the copy holds an ownership file Atlas did not write in that form, so
// removal leaves it. advice gives the command that deletes the copy by hand.
export type KeptCopy = {
  copy: Copy
  reason: string
  unmark: boolean
  editedMarker?: boolean
  advice?: OutputPart[]
}

export function planCopyRemoval(options: {
  root: string
  scope: PathValue
  scopeType: SkillScope
  flags: string | undefined
  name: string
  raw: ReturnType<SkillState['read']>
  state: ReturnType<typeof migrateSkillState>
  selection: SkillSelection | undefined
  pin: SkillPin | undefined
  recordedPin: SkillPin | undefined
  current: SkillHost[]
  remaining: SkillHost[] | undefined
  removed: SkillHost[] | undefined
}): {
  copies: Copy[]
  kept: KeptCopy[]
  owned: (copy: Copy) => boolean
  markerOwned: (copy: Copy) => boolean
  ownership: (copy: Copy) => RemovalOwnership
  others: ReadonlySet<string>
} {
  const {
    root,
    scope,
    scopeType,
    flags,
    name,
    raw,
    state,
    selection,
    pin,
    recordedPin,
    current,
    remaining,
    removed,
  } = options

  const user = scopeType === 'user'

  const location = (path: string) => tryPhysicalPath(path) ?? path

  const keptLocations = hostLocations(scope, scopeType, name, remaining)
  const removedLocations = hostLocations(scope, scopeType, name, removed)

  const candidates = copyCandidates({
    scope,
    scopeType,
    name,
    paths: recordedPin?.paths ?? [],
    installs: installRecords(state, name) ?? [],
    current,
  })

  const recordedDestinations = new Set(
    candidates.flatMap((copy) => (copy.recorded ? [copy.destination] : [])),
  )

  const pinFor = (copy: Copy): CopyPin | undefined =>
    pin && copy.recorded ? copyPin(pin, copy.machine ?? copy.recorded) : pin

  const checks = {
    legacySource: raw.pins[name]?.source,
    root: scope,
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
    const { source, revision, sha256, cache } = pinFor(copy)!

    const { legacySource, catalogRoot } = checks

    return { source, revision, sha256, cache, legacySource, catalogRoot }
  }

  const source =
    pin &&
    sourceFolder(pin.source, (route) => locateSource(root, scope, user, route))

  // The source folders of the other selected skills, which removal keeps.
  const others = selectedSources(
    scope,
    user,
    state.pins,
    state.selections,
    name,
  )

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
        ? deleteAdvice(scope, scopeType, copy.destination)
        : undefined,
    }
  }

  // A remaining host that reads the copy but whose covering folder is
  // another one gets its copy there on the next sync, which then retires
  // this one. OpenCode reads .claude/skills and .agents/skills, for example,
  // and takes .agents/skills once Claude goes.
  const covering = coverSkillDirs(remaining ?? [], scopeType)

  const readerReason = (copy: Copy, place: string) => {
    if (covering.includes(copy.dir)) return 'other selected hosts read it'

    const readers = registry.filter(
      ({ id }) =>
        remaining?.includes(id) &&
        hostLocations(scope, scopeType, name, [id]).has(place),
    )

    const target = covering.find((dir) =>
      readers.some((host) => skillDirs(host, scopeType).includes(dir)),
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

    const entry = stat(copy.destination)

    if (!entry || seen.has(place)) continue

    seen.add(place)

    if (keptLocations.has(place)) {
      if (removedLocations.has(place))
        kept.push({ copy, reason: readerReason(copy, place), unmark: false })

      continue
    }

    if (!entry.isSymbolicLink()) {
      checkCopyFolder(place, entry, {
        recorded: recordedDestinations.has(place),
        flags,
      })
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

    if (
      editedCopy(copy.destination, user, () => pinnedFiles(scope, pinFor(copy)))
    )
      throw new Error(localEditsMessage(copy.destination, 'removing the skill'))

    kept.push(keep(copy, unverified, { verified: false }))
  }

  return { copies, kept, owned, markerOwned, ownership, others }
}

const unverified = 'Atlas could not verify its ownership'
