import { join } from 'node:path'
import {
  portablePath,
  type PathValue,
  readOptional,
  UnsafeDestination,
  type DestinationPlan,
  stat,
  fileIdentity,
} from '../files/index.ts'
import {
  type SkillRoute,
  skillRoute,
  hostUsesRoute,
  checkSkillRoute,
} from './routes.ts'
import {
  type SkillPin,
  personalSkillSource,
  type InstallPath,
  type SkillScope,
  type SkillHost,
} from './state/index.ts'
import {
  ownershipAt,
  markerText,
  verifiedCopy,
  markedAdopted,
} from './ownership.ts'
import { marker } from './resources.ts'
import { type Recovery } from './recovery.ts'
import { type InstallPlan } from './install-plan.ts'
import { snapshot, matchesTree, removeTree } from './transaction-tree.ts'

export type ObsoleteCopy = SkillRoute & {
  adopted?: boolean
  removable: boolean
  skip?: string
  keepRecord?: boolean
  pin?: CopyPin
  identity?: string
}

export type CopyPin = Pick<SkillPin, 'source' | 'revision' | 'sha256'>

// Whether target holds the ownership file Atlas writes for this pin. It does
// not check the copy's other files.
export function matchingMarker(
  target: string,
  pin: CopyPin,
  home?: PathValue,
  options: {
    legacySource?: string
    catalogRoot?: string
  } = {},
): boolean {
  try {
    const installed = ownershipAt(target, home !== undefined)

    if (
      !installed?.source ||
      installed.revision !== pin.revision ||
      installed.sha256 !== pin.sha256
    )
      return false

    const source =
      home === undefined
        ? installed.source
        : personalSkillSource(home, installed.source)

    const legacyCatalog =
      home &&
      options.catalogRoot &&
      personalSkillSource(home, installed.source, options.catalogRoot)

    return (
      (source === pin.source ||
        legacyCatalog === pin.source ||
        installed.source === options.legacySource) &&
      readOptional(join(target, marker)) ===
        markerText({
          source: installed.source,
          revision: installed.revision,
          sha256: pin.sha256,
          adopted: installed.adopted === true,
        })
    )
  } catch (error) {
    if (error instanceof SyntaxError) return false

    throw error
  }
}

// Whether target is an unedited copy that Atlas published for this pin.
export function checkObsolete(
  target: string,
  pin: CopyPin,
  home?: PathValue,
  options: {
    legacySource?: string
    catalogRoot?: string
  } = {},
): boolean {
  return (
    matchingMarker(target, pin, home, options) &&
    verifiedCopy(target, pin.sha256, home !== undefined)
  )
}

export function copyPin(pin: SkillPin, receipt: InstallPath): CopyPin {
  return receipt.sha256 === undefined
    ? pin
    : { source: pin.source, sha256: receipt.sha256, revision: receipt.revision }
}

function obsoleteRouteAvailable(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
) {
  try {
    return (
      skillRoute(root, scope, route.requested).destination === route.destination
    )
  } catch (error) {
    if (
      error instanceof UnsafeDestination ||
      (error as NodeJS.ErrnoException).code === 'ENOTDIR'
    )
      return false

    throw error
  }
}

export function publicationCandidate(recovery: Recovery) {
  const publication = recovery.published && recovery.transaction.publication

  if (!publication) return

  const route = {
    ...recovery.route,
    adopted: publication.adopted,
    identity: publication.tree[0]!.identity,
  }

  return { route, pin: publication }
}

export function planRetirement(options: {
  root: PathValue
  scope: SkillScope
  route: SkillRoute & { adopted?: boolean; identity?: string }
  pin: CopyPin
  destinations: DestinationPlan
  machineHosts?: SkillHost[]
  // Whether the route is one of this machine's install records. A route from
  // the lock alone is not kept as one.
  local?: boolean
  backup?: string
  legacySource?: string
  catalogRoot?: string
}): ObsoleteCopy | undefined {
  const {
    root,
    scope,
    route,
    pin,
    destinations,
    machineHosts,
    local = true,
    backup,
  } = options

  if (machineHosts && !hostUsesRoute(root, route, machineHosts)) {
    // Copies for other machines confer no cleanup authority here.
    if (stat(route.destination))
      destinations.add(route.requested, route.destination)

    return {
      ...route,
      removable: false,
      keepRecord: local,
      skip: 'no selected host on this machine uses it',
    }
  }

  if (!obsoleteRouteAvailable(root, scope, route)) {
    return { ...route, removable: false, skip: 'its recorded route changed' }
  }

  destinations.add(route.requested, route.destination)
  const existing = backup ?? route.destination

  if (!stat(existing)) return

  const sameDirectory =
    route.identity !== undefined && route.identity === fileIdentity(existing)

  if (route.adopted || markedAdopted(existing, scope === 'user'))
    return {
      ...route,
      adopted: true,
      removable: false,
      keepRecord: sameDirectory,
      skip: 'it was adopted',
    }

  const removable =
    sameDirectory &&
    checkObsolete(
      existing,
      pin,
      scope === 'user' ? root : undefined,
      options,
    ) === true

  return { ...route, removable, pin }
}

export function obsoleteMessage(copy: ObsoleteCopy, dryRun: boolean): string {
  if (copy.skip)
    return `Left recorded skill copy at ${portablePath(copy.destination)} because ${copy.skip}.`
  if (!copy.removable)
    return `Left obsolete skill copy at ${portablePath(copy.destination)} because it has local edits or its ownership could not be verified.`

  return dryRun
    ? `Would remove obsolete skill copy ${portablePath(copy.destination)}`
    : `Removed obsolete skill copy at ${portablePath(copy.destination)}.`
}

export function removeObsolete(
  root: PathValue,
  scope: SkillScope,
  plan: Pick<
    InstallPlan,
    'items' | 'obsolete' | 'legacySource' | 'catalogRoot'
  >,
): string[] {
  for (const item of plan.items) checkSkillRoute(root, scope, item)

  return plan.obsolete.flatMap((copy) => {
    if (copy.skip) return [obsoleteMessage(copy, false)]

    checkSkillRoute(root, scope, copy)

    if (!stat(copy.destination)) return []

    const removable =
      copy.removable &&
      copy.identity === fileIdentity(copy.destination) &&
      checkObsolete(
        copy.destination,
        copy.pin!,
        scope === 'user' ? root : undefined,
        plan,
      ) === true

    if (removable) {
      checkSkillRoute(root, scope, copy)
      const tree = snapshot(copy.destination)

      if (
        !matchesTree(copy.destination, tree) ||
        !checkObsolete(
          copy.destination,
          copy.pin!,
          scope === 'user' ? root : undefined,
          plan,
        )
      ) {
        return [obsoleteMessage({ ...copy, removable: false }, false)]
      }

      removeTree(copy.destination, tree)
    }

    return [obsoleteMessage({ ...copy, removable }, false)]
  })
}
