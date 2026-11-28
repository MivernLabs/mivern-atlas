import {
  portablePath,
  type PathValue,
  UnsafeDestination,
  type DestinationPlan,
  stat,
  fileIdentity,
  inside,
  tryPhysicalPath,
} from '../files/index.ts'
import {
  type SkillRoute,
  skillRoute,
  hostUsesRoute,
  checkSkillRoute,
} from './routes.ts'
import {
  type SkillPin,
  type InstallPath,
  type SkillScope,
  type SkillHost,
} from './state/index.ts'
import { type CopyPin, checkObsolete } from './ownership.ts'
import { deleteAdvice, unprovenCopy, unprovenReasons } from './kept-copy.ts'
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
  // The command that deletes a copy Atlas keeps, as a sentence.
  advice?: string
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

  // An in-place update keeps the folder it updated.
  const root = recovery.transaction.inPlace
    ? recovery.transaction.previous!
    : publication.tree

  const route = {
    ...recovery.route,
    adopted: publication.adopted,
    identity: root[0]!.identity,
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
  // Whether the route is one of this machine's install records. Only such a
  // record shows that Atlas created the copy, and a route from the lock alone
  // is not kept as one.
  local?: boolean
  // The skill's source folder, which Atlas never deletes.
  source?: string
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
    source,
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

  const identity = fileIdentity(existing)

  const sameDirectory =
    route.identity !== undefined && route.identity === identity

  const advice = deleteAdvice(root, scope, route.destination)

  if (source !== undefined && inside(physical(existing), physical(source)))
    return {
      ...route,
      removable: false,
      skip: "it is the skill's source folder",
    }

  const unproven = unprovenCopy(local ? route : undefined, identity)

  if (unproven)
    return {
      ...route,
      removable: false,
      keepRecord: unproven === 'adopted' && sameDirectory,
      skip:
        unproven === 'adopted' ? 'it was adopted' : unprovenReasons[unproven],
      advice,
    }

  const removable = checkObsolete(
    existing,
    pin,
    scope === 'user' ? root : undefined,
    options,
  )

  return removable
    ? { ...route, removable, pin }
    : { ...route, removable, pin, advice }
}

function physical(path: string) {
  return tryPhysicalPath(path) ?? path
}

export function obsoleteMessage(copy: ObsoleteCopy, dryRun: boolean): string {
  const advice = copy.advice ?? ''

  if (copy.skip)
    return `Left recorded skill copy at ${portablePath(copy.destination)} because ${copy.skip}.${advice}`
  if (!copy.removable)
    return `Left obsolete skill copy at ${portablePath(copy.destination)} because it has local edits or its ownership could not be verified.${advice}`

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
        return [obsoleteMessage(kept(copy), false)]
      }

      removeTree(copy.destination, tree)
    }

    return [obsoleteMessage(removable ? copy : kept(copy), false)]
  })

  function kept(copy: ObsoleteCopy): ObsoleteCopy {
    return {
      ...copy,
      removable: false,
      advice: copy.advice ?? deleteAdvice(root, scope, copy.destination),
    }
  }
}
