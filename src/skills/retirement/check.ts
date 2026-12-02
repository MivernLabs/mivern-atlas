import { basename, dirname, join } from 'node:path'
import {
  type PathValue,
  DestinationPlan,
  diskCase,
  fileIdentity,
  tryPhysicalPath,
  windowsSpelling,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import { errorMessage } from '../../errors/index.ts'
import {
  type SkillScope,
  type SkillHost,
  type SkillPin,
  type migrateSkillState,
  installRecords,
  matchingPin,
} from '../state/index.ts'
import { selectedSources } from '../kept-copy.ts'
import {
  type SkillRoute,
  decodeRoute,
  selectionRoot,
  skillDestination,
  skillResources,
  skillRoute,
} from '../routes.ts'
import { sourceFolder, locateSource } from '../sources.ts'
import { syncHosts } from '../sync-hosts.ts'
import { planTarget } from '../install/index.ts'
import { movedPackSources } from '../moved-sources.ts'
import { isUnsearchableFolder } from './host-folders.ts'
import { type ObsoleteCopy, copyPin, planRetirement } from './retire.ts'

function physical(path: string): string {
  return (
    tryPhysicalPath(path) ??
    join(tryPhysicalPath(dirname(path)) ?? dirname(path), basename(path))
  )
}

function tryIdentity(path: string): string | undefined {
  try {
    return fileIdentity(path)
  } catch {
    return undefined
  }
}

function sameCaseFolder(first: string, second: string): boolean {
  if (physical(dirname(first)) !== physical(dirname(second))) return false

  return (
    diskCase(dirname(first)) !== 'sensitive' &&
    basename(first).toLowerCase() === basename(second).toLowerCase()
  )
}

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

// Sync checks for doctor: targets and targetOf match scanned folders to
// selected sync routes, checkTarget runs sync's route, destination, and
// planTarget checks in sync's order, and retire plans retirement for an
// obsolete copy (reporting 'failed' on unreadable lock/route and blocked
// when an install check stops sync first).
export type RetirementCheck = {
  targets: (name: string) => ReadonlySet<string>
  targetOf: (copy: string) => SyncTargetMatch | undefined
  checkTarget: (
    name: string,
    requested: string,
    files?: readonly { path: string }[],
  ) => TargetCheckResult
  retire: (
    name: string,
    copy: string,
  ) =>
    | { copy: ObsoleteCopy; blocked?: string }
    | { error: unknown; blocked?: string }
    | 'failed'
    | undefined
}

export function retirementCheck(options: {
  root: PathValue
  scope: SkillScope
  state: ReturnType<typeof migrateSkillState>
  legacyPins: Record<string, { source: string } | undefined>
  active?: SkillHost[]
  profile: boolean
}): RetirementCheck {
  const { root, scope, state, legacyPins, active, profile } = options
  const user = scope === 'user'
  const sources = selectedSources(root, user, state.pins, state.selections)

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

  const targetOf = (copy: string): SyncTargetMatch | undefined => {
    const copyPhysical = physical(copy)
    const copyIdentity = tryIdentity(copy)

    for (const name of Object.keys(state.selections)) {
      for (const requested of requests(name)) {
        const destination = targetDestination(requested)

        const matched =
          copyPhysical === physical(requested) ||
          copyPhysical === destination ||
          (copyIdentity !== undefined &&
            copyIdentity === tryIdentity(destination)) ||
          sameCaseFolder(copy, destination)

        if (matched) return { name, requested, destination }
      }
    }
  }

  const planTargetAt = (name: string, pin: SkillPin, destination: string) => {
    const selection = state.selections[name]!

    const moved = movedPackSources({
      root: user ? selectionRoot(root, selection) : root.written,
      selection,
      skill: pin,
      records: installRecords(state, name),
      home: user ? root : undefined,
    })

    planTarget({
      target: destination,
      skill: { source: pin.source, revision: pin.revision, files: [] },
      sha256: pin.sha256,
      home: user ? root : undefined,
      legacySource: legacyPins[name]?.source,
      catalogRoot: user ? selectionRoot(root, selection) : undefined,
      moved,
    })
  }

  // Runs sync's target checks in sync's order: skillRoute, Windows spelling,
  // skillDestination, and planTarget.
  const checkTarget = (
    name: string,
    requested: string,
    files?: readonly { path: string }[],
  ): TargetCheckResult => {
    const selection = state.selections[name]
    const pin = selection && matchingPin(state, name, selection)
    const fallback = targetDestination(requested)

    if (!selection || !pin) return { destination: fallback }

    let route: SkillRoute

    try {
      route = skillRoute(root, scope, requested)
    } catch (error) {
      return { destination: fallback, error }
    }

    const { destination } = route

    if (process.platform === 'win32') {
      try {
        windowsSpelling(destination)
      } catch (error) {
        return { destination, error }
      }
    }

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
      skillDestination(root, scope, route, skillResources(files ?? []))
      planTargetAt(name, pin, destination)

      return { destination }
    } catch (error) {
      return { destination, error }
    }
  }

  // The message of the first install check that stops sync, as planTarget
  // throws it for the skill's new folders.
  const blocked = (
    name: string,
    pin: ReturnType<typeof lockedPin>,
  ): string | undefined => {
    for (const requested of requests(name)) {
      try {
        planTargetAt(name, pin, skillRoute(root, scope, requested).destination)
      } catch (error) {
        return errorMessage(error)
      }
    }
  }

  const retire = (name: string, copy: string) => {
    const selection = state.selections[name]!
    const pin = matchingPin(state, name, selection)

    if (!pin) return 'failed' as const

    const installs = installRecords(state, name)
    const { machineHosts, skip } = hosts(name)

    if (skip) return

    for (const path of pin.paths ?? []) {
      let decoded: SkillRoute

      try {
        decoded = decodeRoute(root, scope, name, path)
      } catch {
        // Doctor reports a route that sync cannot decode elsewhere.
        return 'failed' as const
      }

      const route = { ...path, ...decoded }

      if (physical(route.destination) !== physical(copy)) continue

      const stop = blocked(name, pin)

      try {
        const retired = planRetirement({
          root,
          scope,
          name,
          route,
          pin: copyPin(pin, path),
          destinations: new DestinationPlan(root),
          machineHosts,
          local:
            installs?.some(
              ({ requested, destination }) =>
                requested === path.requested &&
                destination === path.destination,
            ) ?? false,
          source: sourceFolder(pin.source, (folder) =>
            locateSource(root.written, root, user, folder),
          ),
          sources,
          legacySource: legacyPins[name]?.source,
          catalogRoot: user ? selectionRoot(root, selection) : undefined,
        })

        return retired && { copy: retired, blocked: stop }
      } catch (error) {
        return { error, blocked: stop }
      }
    }
  }

  return { targets, targetOf, checkTarget, retire }
}
