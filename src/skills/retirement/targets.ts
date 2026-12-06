import { basename, dirname, join } from 'node:path'
import {
  type DestinationOverlap,
  type DiskCase,
  type PathValue,
  diskCase,
  windowsSpelling,
} from '../../files/index.ts'
import { type CommandScope } from '../../output/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import {
  type SkillHost,
  type SkillPin,
  type migrateSkillState,
  installRecords,
  matchingPin,
} from '../state/index.ts'
import {
  type SkillRoute,
  selectionRoot,
  skillDestination,
  skillResources,
  skillRoute,
  recordRoute,
  skillInstallRoute,
} from '../routes.ts'
import { syncHosts } from '../sync-hosts.ts'
import { planTarget } from '../install/index.ts'
import { editedMarker } from '../ownership.ts'
import { EditedMarkerUpdateStop } from '../marker-messages.ts'
import { movedPackSources } from '../moved-sources.ts'
import { type SourceFolders } from '../source-holders.ts'
import { copyPin } from './retire.ts'
import { isUnsearchableFolder } from './host-folders.ts'
import {
  asciiLower,
  physical,
  sameDiskFolder,
  tryIdentity,
} from './folder-match.ts'

export type SyncTargetMatch = {
  name: string
  requested: string
  destination: string
}

export type TargetCheckResult = {
  destination: string
  error?: unknown
  uncachedUnsearchable?: boolean
}

type TargetIndex = {
  byPhysical: Map<string, SyncTargetMatch>
  byLower: Map<string, SyncTargetMatch>
  byIdentity: Map<string, SyncTargetMatch>
}

export function targetChecker(
  options: {
    root: PathValue
    state: ReturnType<typeof migrateSkillState>
    legacyPins: Record<string, { source: string } | undefined>
    active?: SkillHost[]
    profile: boolean
    overlap?: DestinationOverlap
    sources: SourceFolders
  } & CommandScope,
) {
  const { root, scope, state, legacyPins, active, profile, overlap } = options
  const user = scope === 'user'
  const caseRules = new Map<string, DiskCase>()

  const folderCase = (dir: string): DiskCase => {
    const cached = caseRules.get(dir)

    if (cached !== undefined) return cached

    const rule = diskCase(dir)
    caseRules.set(dir, rule)

    return rule
  }

  const hosts = (name: string) =>
    syncHosts({
      name,
      selection: state.selections[name]!,
      installs: installRecords(state, name),
      active,
      profile,
    })

  // The folders sync installs the skill into for its hosts on this machine.
  const requests = (name: string) => {
    const planned = hosts(name)

    return planned.skip
      ? []
      : coverSkillDirs(planned.hosts, scope).map((dir) =>
          join(root.written, dir, name),
        )
  }

  const targets = (name: string) =>
    new Set(requests(name).map((requested) => physical(requested)))

  const targetDestination = (requested: string): string => {
    try {
      return skillRoute(root, scope, requested).destination
    } catch {
      return physical(requested)
    }
  }

  // Build the lookup index of selected targets once per doctor run.
  let index: TargetIndex | undefined

  const getIndex = (): TargetIndex => {
    if (index !== undefined) return index

    const byPhysical = new Map<string, SyncTargetMatch>()
    const byLower = new Map<string, SyncTargetMatch>()
    const byIdentity = new Map<string, SyncTargetMatch>()

    for (const name of Object.keys(state.selections)) {
      for (const requested of requests(name)) {
        const destination = targetDestination(requested)
        const match: SyncTargetMatch = { name, requested, destination }
        byPhysical.set(physical(requested), match)
        byPhysical.set(destination, match)
        const parent = physical(dirname(destination))
        byLower.set(`${parent}\0${asciiLower(basename(destination))}`, match)
        const identity = tryIdentity(destination)

        if (identity !== undefined) byIdentity.set(identity, match)
      }
    }

    index = { byPhysical, byLower, byIdentity }

    return index
  }

  const targetOf = (copy: string): SyncTargetMatch | undefined => {
    const { byPhysical, byLower, byIdentity } = getIndex()
    const copyPhysical = physical(copy)
    const exact = byPhysical.get(copyPhysical)

    if (exact !== undefined) return exact

    const parent = physical(dirname(copyPhysical))

    const lower = byLower.get(
      `${parent}\0${asciiLower(basename(copyPhysical))}`,
    )

    if (lower !== undefined && folderCase(parent) !== 'sensitive') return lower

    if (byIdentity.size === 0) return undefined

    const identity = tryIdentity(copyPhysical)

    return identity !== undefined ? byIdentity.get(identity) : undefined
  }

  const planTargetAt = (
    name: string,
    pin: SkillPin,
    route: SkillRoute,
    files?: readonly { path: string }[],
  ) => {
    const selection = state.selections[name]!

    const { requested, destination } = recordRoute(root, route)
    const records = installRecords(state, name)

    const receipt = records?.find(
      (copy) =>
        copy.requested === requested && copy.destination === destination,
    )

    const moved = movedPackSources({
      root: user ? selectionRoot(root, selection) : root.written,
      selection,
      skill: pin,
      records,
      home: user ? root : undefined,
    })

    const target = route.destination
    const home = user ? root : undefined
    const copy = receipt && copyPin(pin, receipt, moved)

    const recorded =
      copy && receipt.identity !== undefined
        ? {
            pin: copy.sha256 === pin.sha256 ? { ...copy, files } : copy,
            identity: receipt.identity,
          }
        : undefined

    const markerCheck = {
      root,
      home,
      legacySource: legacyPins[name]?.source,
      catalogRoot: user ? selectionRoot(root, selection) : undefined,
      moved,
    }

    const action = planTarget({
      ...markerCheck,
      route,
      skill: { source: pin.source, revision: pin.revision, files: [] },
      sha256: pin.sha256,
      previous: pin,
      recorded,
      installs: records,
      sources: options.sources,
      locked: pin.sha256,
      flags: options.flags,
      files,
      diagnoseMissingBundle: true,
    })

    if (
      action === 'update' &&
      recorded &&
      editedMarker(target, recorded.pin, recorded.identity, home, markerCheck)
    )
      throw new EditedMarkerUpdateStop({ target, flags: options.flags })
  }

  const overlapError = (requested: string) =>
    overlap?.requested === requested ? overlap : undefined

  const routeOverlapError = (route: SkillRoute) =>
    overlap !== undefined &&
    overlap.requested === route.requested &&
    overlap.destination === route.destination
      ? overlap
      : undefined

  // Runs sync's target checks in sync's order: install route, Windows spelling,
  // DestinationPlan overlap, skillDestination, and planTarget.
  const checkTarget = (
    name: string,
    requested: string,
    files?: readonly { path: string }[],
  ): TargetCheckResult => {
    const selection = state.selections[name]
    const pin = selection && matchingPin(state, name, selection)

    if (!pin) return { destination: targetDestination(requested) }

    const recordedDestinations = (pin.paths ?? []).map(({ destination }) =>
      join(root.resolved, destination),
    )

    let route: SkillRoute

    try {
      route = skillInstallRoute(root, requested, {
        ...options,
        recordedDestinations,
      })
    } catch (error) {
      return { destination: physical(requested), error }
    }

    const { destination } = route

    if (process.platform === 'win32') {
      try {
        windowsSpelling(destination)
      } catch (error) {
        return { destination, error }
      }
    }

    const targetOverlap = routeOverlapError(route)

    if (targetOverlap !== undefined)
      return { destination, error: targetOverlap }

    if (files === undefined && isUnsearchableFolder(destination)) {
      return {
        destination,
        uncachedUnsearchable: true,
        error: Object.assign(new Error(`Cannot search ${destination}`), {
          code: process.platform === 'win32' ? 'EPERM' : 'EACCES',
        }),
      }
    }

    try {
      skillDestination(root, scope, route, skillResources(files ?? []), {
        inspectMarker: true,
      })

      planTargetAt(name, pin, route, files)

      return { destination }
    } catch (error) {
      return { destination, error }
    }
  }

  const sameFolder = (first: string, second: string) =>
    sameDiskFolder(first, second, folderCase)

  return {
    hosts,
    requests,
    targets,
    targetOf,
    overlapError,
    routeOverlapError,
    checkTarget,
    sameFolder,
  }
}
