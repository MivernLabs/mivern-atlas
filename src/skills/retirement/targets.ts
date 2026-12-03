import { basename, dirname, join } from 'node:path'
import {
  type DiskCase,
  type PathValue,
  diskCase,
  fileIdentity,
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
import { movedPackSources } from '../moved-sources.ts'
import { tryPhysicalAlias } from '../path-forms.ts'
import { copyPin } from './retire.ts'
import { isUnsearchableFolder } from './host-folders.ts'

export function physical(path: string): string {
  const parent = dirname(path)

  return (
    tryPhysicalAlias(path) ??
    join(tryPhysicalAlias(parent) ?? parent, basename(path))
  )
}

export function tryIdentity(path: string): string | undefined {
  try {
    return fileIdentity(path)
  } catch {
    return undefined
  }
}

export function hasDeniedIdentity(
  path: string,
  deniedIdentities?: ReadonlySet<string>,
): boolean {
  if (!deniedIdentities || deniedIdentities.size === 0) return false

  const identity = tryIdentity(path)

  return identity !== undefined && deniedIdentities.has(identity)
}

// Fold only ASCII A-Z so non-ASCII characters such as the Kelvin sign
// (U+212A) never match ASCII letters that NTFS keeps apart.
function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

// Whether two paths refer to the same folder on disk by physical path,
// folder case rule, or filesystem identity. Checks ASCII-folded basenames
// before calling diskCase so unrelated names never list the parent folder.
export function sameDiskFolder(
  first: string,
  second: string,
  folderCase: (dir: string) => DiskCase = diskCase,
): boolean {
  const firstPhysical = physical(first)
  const secondPhysical = physical(second)

  if (firstPhysical === secondPhysical) return true

  const firstBase = basename(firstPhysical)
  const secondBase = basename(secondPhysical)

  if (
    firstBase !== secondBase &&
    asciiLower(firstBase) === asciiLower(secondBase)
  ) {
    const parent = physical(dirname(firstPhysical))

    if (
      parent === physical(dirname(secondPhysical)) &&
      folderCase(parent) !== 'sensitive'
    )
      return true
  }

  const firstIdentity = tryIdentity(firstPhysical)

  return (
    firstIdentity !== undefined && firstIdentity === tryIdentity(secondPhysical)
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
  } & CommandScope,
) {
  const { root, scope, state, legacyPins, active, profile } = options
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

    planTarget({
      target: route.destination,
      skill: { source: pin.source, revision: pin.revision, files: [] },
      sha256: pin.sha256,
      root,
      previous: pin,
      recorded:
        receipt?.identity === undefined
          ? undefined
          : {
              pin: { ...copyPin(pin, receipt, moved), files },
              identity: receipt.identity,
            },
      flags: options.flags,
      files,
      diagnoseMissingBundle: true,
      home: user ? root : undefined,
      legacySource: legacyPins[name]?.source,
      catalogRoot: user ? selectionRoot(root, selection) : undefined,
      moved,
    })
  }

  // Runs sync's target checks in sync's order: install route, Windows spelling,
  // skillDestination, and planTarget.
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

  return { hosts, requests, targets, targetOf, checkTarget, sameFolder }
}
