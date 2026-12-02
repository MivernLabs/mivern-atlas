import {
  mark,
  toned,
  type OutputLine,
  type OutputPart,
} from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  UnsafeDestination,
  type DestinationPlan,
  stat,
  fileIdentity,
  tryPhysicalPath,
} from '../../files/index.ts'
import {
  type SkillRoute,
  skillRoute,
  hostUsesRoute,
  checkSkillRoute,
} from '../routes.ts'
import {
  type SkillPin,
  type InstallPath,
  type SkillScope,
  type SkillHost,
} from '../state/index.ts'
import { type CopyPin, checkObsolete, pinnedFiles } from '../ownership.ts'
import {
  deleteAdvice,
  heldSource,
  unprovenCopy,
  unprovenReasons,
} from '../kept-copy.ts'
import { type Recovery } from '../recovery/index.ts'
import { type InstallPlan } from '../install/index.ts'
import { journalRemoval, applyRemoval } from '../removal/index.ts'

export type ObsoleteCopy = SkillRoute & {
  name: string
  adopted?: boolean
  removable: boolean
  skip?: string
  keepRecord?: boolean
  pin?: CopyPin
  identity?: string
  // The command that deletes a copy Atlas keeps, as a sentence.
  advice?: OutputPart[]
}

// The pin of the copy an install record names. A copy of an earlier version
// whose folder moved names the source that version had.
export function copyPin(
  pin: SkillPin,
  receipt: InstallPath,
  moved?: ReadonlyMap<string, string>,
): CopyPin {
  if (receipt.sha256 === undefined) return pin

  const source =
    (receipt.revision !== undefined && moved?.get(receipt.revision)) ||
    pin.source

  return {
    source,
    sha256: receipt.sha256,
    revision: receipt.revision,
    cache: receipt.sha256 === pin.sha256 ? pin.cache : undefined,
  }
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
  name: string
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
  // The source folders of the other skills the scope selects or the command
  // loads, which Atlas never deletes either.
  sources?: ReadonlySet<string>
  backup?: string
  legacySource?: string
  catalogRoot?: string
  onMissingBundle?: () => void
}): ObsoleteCopy | undefined {
  const {
    root,
    scope,
    name,
    pin,
    destinations,
    machineHosts,
    local = true,
    source,
    backup,
  } = options

  const route = { ...options.route, name }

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

  // A link the user put in place of the copy leads to a folder Atlas never
  // checked. Sync drops the record, so it gives the command that deletes
  // only the link first.
  if (!obsoleteRouteAvailable(root, scope, route)) {
    const linked = stat(route.destination)?.isSymbolicLink() === true

    return {
      ...route,
      removable: false,
      skip: 'its recorded route changed',
      advice: linked ? deleteAdvice(root, scope, route.destination) : undefined,
    }
  }

  destinations.add(route.requested, route.destination)
  const existing = backup ?? route.destination

  if (!stat(existing)) return

  const identity = fileIdentity(existing)

  const sameDirectory =
    route.identity !== undefined && route.identity === identity

  const advice = deleteAdvice(root, scope, route.destination)

  const held = heldSource(existing, source, options.sources ?? new Set())

  if (held)
    return {
      ...route,
      removable: false,
      skip: held.reason,
      advice: held.advise ? advice : undefined,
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

export function obsoleteMessage(
  copy: ObsoleteCopy,
  dryRun: boolean,
): OutputLine {
  const path = mark('path', portablePath(copy.destination))
  const advice = copy.advice ?? []

  if (copy.skip)
    return toned('warning', [
      'Left recorded skill copy at ',
      path,
      ` because ${copy.skip}.`,
      ...advice,
    ])
  if (!copy.removable)
    return toned('warning', [
      'Left obsolete skill copy at ',
      path,
      ' because it has local edits or its ownership could not be verified.',
      ...advice,
    ])

  return toned('success', [
    dryRun
      ? 'Would remove obsolete skill copy at '
      : 'Removed obsolete skill copy at ',
    path,
    '.',
  ])
}

// Retires the copies a plan no longer uses. Each removable copy gets a
// removal journal before Atlas moves it, as skill remove does, so the next
// sync finishes a retirement that stopped partway with the same checks.
// afterRemove lets tests interrupt the deletion.
export function removeObsolete(
  root: PathValue,
  scope: SkillScope,
  plan: Pick<
    InstallPlan,
    'items' | 'obsolete' | 'legacySource' | 'catalogRoot' | 'sources'
  >,
  afterRemove?: (file: string) => void,
): OutputLine[] {
  for (const item of plan.items) checkSkillRoute(root, scope, item)

  const home = scope === 'user' ? root : undefined

  // The copies this plan installs, the folders selectedReaders gives for
  // recovery. Atlas resolves them again right before it deletes a copy.
  const readers = () =>
    new Set(plan.items.map(({ destination }) => physical(destination)))

  return plan.obsolete.flatMap((copy) => {
    if (copy.skip) return [obsoleteMessage(copy, false)]

    checkSkillRoute(root, scope, copy)

    if (!stat(copy.destination)) return []

    const owned = () =>
      copy.removable &&
      copy.identity === fileIdentity(copy.destination) &&
      checkObsolete(copy.destination, copy.pin!, home, { ...plan, root })

    if (!owned()) return [obsoleteMessage(kept(copy), false)]

    const { source, revision, sha256, cache } = copy.pin!

    const journal = journalRemoval({
      root,
      scope,
      name: copy.name,
      route: copy,
      ownership: {
        source,
        revision,
        sha256,
        cache,
        legacySource: plan.legacySource,
        catalogRoot: plan.catalogRoot,
      },
      owned,
      pinned: pinnedFiles(root, copy.pin),
    })

    // Recovery's checks run again right before Atlas moves the copy,
    // including the source folders of the other skills.
    const step = applyRemoval(root, scope, journal, {
      readers,
      loading: plan.sources,
      afterRemove,
    })

    if (step.action !== 'keep') return [obsoleteMessage(copy, false)]

    return [
      toned('warning', [
        'Left obsolete skill copy at ',
        mark('path', portablePath(copy.destination)),
        ` because ${step.reason}.`,
        ...(step.advice ?? []),
      ]),
    ]
  })

  function kept(copy: ObsoleteCopy): ObsoleteCopy {
    return {
      ...copy,
      removable: false,
      advice: copy.advice ?? deleteAdvice(root, scope, copy.destination),
    }
  }
}
