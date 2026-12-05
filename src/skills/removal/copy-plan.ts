import { join } from 'node:path'
import { deleteFolderPath } from '../../git/index.ts'
import { scopedCommand, type OutputPart } from '../../output/index.ts'
import {
  type PathValue,
  stat,
  tryPhysicalPath,
  fileIdentity,
} from '../../files/index.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillHost,
  type SkillPin,
  type SkillSelection,
  type migrateSkillState,
  installRecords,
  skillStateLabel,
} from '../state/index.ts'
import { copyFileObstruction } from '../copy-obstruction.ts'
import { selectionRoot } from '../routes.ts'
import { sourceFolder, locateSource } from '../sources.ts'
import { copyPin } from '../retirement/index.ts'
import {
  type CopyPin,
  checkObsolete,
  markerStatus,
  SkillLocalEdits,
  pinnedFiles,
  editedMarker,
} from '../ownership.ts'
import {
  copyPathDeleteAdvice,
  heldSource,
  selectedSources,
  unprovenCopy,
  unprovenReasons,
} from '../kept-copy.ts'
import { type SourceFolders, knownSourceHoldText } from '../source-holders.ts'
import { unpinnedSourceAdvice } from '../unpinned-sources.ts'
import { hostLocations } from '../readers.ts'
import { marker } from '../resources.ts'
import {
  foreignMarkerReason,
  nonFileMarkerMessage,
} from '../marker-messages.ts'
import { hasForeignMarker } from '../marker-source.ts'
import { movedPackSources } from '../moved-sources.ts'
import { statOptionalSkillPath } from '../link-limits.ts'
import { type RemovalOwnership } from '../transactions/index.ts'
import { remainingReaderReason } from './reader-reason.ts'
import { type Copy, copyCandidates, editedCopy } from './candidates.ts'

// A copy removal keeps. unmark authorizes removing an exact marker.
// editedMarker means the marker edit kept the copy. leftEditedMarker means
// the copy stays for another reason and removal leaves its edited marker.
// markerIssue describes a non-file replacement.
// advice tells the user what to do with the folder.
export type KeptCopy = {
  copy: Copy
  reason?: string
  unmark: boolean
  editedMarker?: boolean
  leftEditedMarker?: boolean
  markerIssue?: string | undefined
  advicePath?: string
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
  others: SourceFolders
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

  const moved =
    pin &&
    selection &&
    movedPackSources({
      root: checks.catalogRoot ?? root,
      selection,
      skill: pin,
      records: installRecords(state, name),
      home,
    })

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

  // The state of the copy's marker. Without a pin, only the file's form
  // shows whether it differs from the file Atlas writes.
  const copyMarkerStatus = (copy: Copy) =>
    markerStatus(copy.destination, pinFor(copy), home, checks)

  const markerOwned = (copy: Copy) => copyMarkerStatus(copy) === 'matching'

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
    reason: string | undefined,
    { advise = true, verified = true, requireMatchingMarker = false } = {},
  ): KeptCopy => {
    const linked = stat(copy.destination)?.isSymbolicLink() === true
    const status = copyMarkerStatus(copy)
    const unmark = !linked && verified && status === 'matching'

    const entry =
      !linked && !unmark ? stat(join(copy.destination, marker)) : undefined

    const canAdvise =
      advise &&
      (!requireMatchingMarker ||
        linked ||
        (pin !== undefined && status === 'matching'))

    return {
      copy,
      reason,
      unmark,
      leftEditedMarker: status === 'edited',
      markerIssue: nonFileMarkerMessage(copy.destination, entry),
      advice: canAdvise
        ? copyPathDeleteAdvice(scope, scopeType, copy.destination)
        : undefined,
    }
  }

  const copies: Copy[] = []
  const kept: KeptCopy[] = []
  const seen = new Set<string>()

  for (const copy of candidates) {
    const place = location(copy.destination)

    const entry = statOptionalSkillPath(copy.destination)

    if (!entry || seen.has(place)) continue

    seen.add(place)

    if (keptLocations.has(place)) {
      if (removedLocations.has(place)) {
        kept.push({
          copy,
          reason: remainingReaderReason({
            scope,
            scopeType,
            name,
            remaining,
            dir: copy.dir,
            place,
          }),
          unmark: false,
        })
      }

      continue
    }

    if (!entry.isSymbolicLink() && !entry.isDirectory()) {
      const obstruction = copyFileObstruction(
        place,
        recordedDestinations.has(place),
      )

      const hostFlags = removed?.map((host) => ` --host ${host}`).join('') ?? ''

      const retry = scopedCommand(
        `atlas skill remove ${name}${hostFlags}`,
        flags,
      )

      throw new Error(`${obstruction} Then run ${retry}.`)
    }

    const held = heldSource(copy.destination, source, others)

    if (held) {
      if (held.kind === 'unpinned') {
        const keptCopy = keep(copy, undefined, { advise: false })
        keptCopy.advice = [' ', ...unpinnedSourceAdvice(held.sources, flags)]
        kept.push(keptCopy)
      } else if (held.kind === 'selected') {
        const keptCopy = keep(copy, undefined, { advise: false })
        keptCopy.advice = [' ', knownSourceHoldText(held.match)]
        kept.push(keptCopy)
      } else {
        kept.push(keep(copy, held.reason, { advise: false }))
      }

      continue
    }

    const unproven = unprovenCopy(copy.machine, fileIdentity(copy.destination))

    if (!pin) {
      kept.push(
        unproven === 'adopted'
          ? keep(copy, unprovenReasons.adopted)
          : keep(copy, unverified, {
              verified: false,
              requireMatchingMarker: unproven === 'unrecorded',
            }),
      )

      continue
    }

    if (unproven) {
      kept.push(
        keep(copy, unprovenReasons[unproven], {
          requireMatchingMarker: unproven === 'unrecorded',
        }),
      )

      continue
    }

    if (entry.isSymbolicLink()) {
      kept.push({
        copy,
        reason: unprovenReasons.replaced,
        unmark: false,
        advice: copyPathDeleteAdvice(scope, scopeType, copy.destination),
      })

      continue
    }

    if (owned(copy)) {
      copies.push(copy)
      continue
    }

    const expected = pinFor(copy)

    if (expected === undefined) {
      kept.push(keep(copy, unverified, { verified: false }))
      continue
    }

    if (
      hasForeignMarker(copy.destination, expected.source, home, {
        ...checks,
        moved,
      })
    ) {
      kept.push(keep(copy, foreignMarkerReason, { verified: false }))
      continue
    }

    const markerIssue = nonFileMarkerMessage(
      copy.destination,
      stat(join(copy.destination, marker)),
    )

    if (
      !markerIssue &&
      editedMarker(
        copy.destination,
        expected,
        copy.machine?.identity,
        home,
        checks,
      )
    ) {
      kept.push({
        copy,
        unmark: false,
        editedMarker: true,
        advicePath: deleteFolderPath(copy.destination),
        advice: copyPathDeleteAdvice(scope, scopeType, copy.destination),
      })

      continue
    }

    if (
      editedCopy(copy.destination, user, () => pinnedFiles(scope, expected))
    ) {
      throw new SkillLocalEdits(
        skillStateLabel(scope, scopeType, copy.destination),
        'removing the skill',
      )
    }

    kept.push(keep(copy, unverified, { verified: false }))
  }

  return { copies, kept, owned, markerOwned, ownership, others }
}

const unverified = 'Atlas could not verify its ownership'
