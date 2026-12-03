import { join } from 'node:path'
import { type OutputPart } from '../../output/index.ts'
import {
  type PathValue,
  UnsafeDestination,
  type DestinationPlan,
  stat,
  fileIdentity,
  isAccessDenied,
} from '../../files/index.ts'
import { type SkillRoute, skillRoute, hostUsesRoute } from '../routes.ts'
import {
  type SkillPin,
  type InstallPath,
  type SkillScope,
  type SkillHost,
} from '../state/index.ts'
import { type CopyPin, checkObsolete, editedMarker } from '../ownership.ts'
import { marker } from '../resources.ts'
import {
  foreignMarkerReason,
  nonFileMarkerMessage,
} from '../marker-messages.ts'
import { hasForeignMarker } from '../marker-source.ts'
import {
  type HeldSource,
  copyPathDeleteAdvice,
  deleteAdvice,
  heldSource,
  unprovenCopy,
  unprovenReasons,
} from '../kept-copy.ts'
import { SourceFolders, knownSourceHoldText } from '../source-holders.ts'
import { unpinnedSourceAdvice } from '../unpinned-sources.ts'
import { type Recovery } from '../recovery/index.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { errorCode, isBrokenPathCode } from '../link-walk.ts'
import { statOptionalSkillPath, statRetiringSkillPath } from '../link-limits.ts'

export type ObsoleteCopy = SkillRoute & {
  name: string
  adopted?: boolean
  removable: boolean
  editedMarker?: boolean
  skip?: string
  nonFolder?: 'file' | 'entry'
  markerIssue?: string | undefined
  keepRecord?: boolean
  pin?: CopyPin
  identity?: string
  // Source protection reason when the copy holds a skill's source or route.
  held?: HeldSource
  // Guidance for a copy Atlas keeps.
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
    const code = errorCode(error)

    if (error instanceof UnsafeDestination || code === 'ENOTDIR') return false

    if (code !== undefined && !isBrokenPathCode(code)) {
      throw new UnsafeDestination(unresolvedMessage(route.requested, code), {
        cause: error,
      })
    }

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
  flags: string | undefined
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
  sources?: SourceFolders
  backup?: string
  legacySource?: string
  catalogRoot?: string
  onMissingBundle?: () => void
  moved?: ReadonlyMap<string, string> | undefined
}): ObsoleteCopy | undefined {
  const {
    root,
    scope,
    name,
    flags,
    pin,
    destinations,
    machineHosts,
    local = true,
    source,
    backup,
    sources = new SourceFolders(),
  } = options

  const route = { ...options.route, name }

  if (machineHosts && !hostUsesRoute(root, route, machineHosts)) {
    // Copies for other machines confer no cleanup authority here.
    if (statOptionalSkillPath(route.destination))
      destinations.add(route.requested, route.destination)

    return {
      ...route,
      removable: false,
      keepRecord: local,
      skip: 'no selected host on this machine uses it',
    }
  }

  if (!obsoleteRouteAvailable(root, scope, route)) {
    const linked = statRetiringSkillPath(route.destination)?.isSymbolicLink()

    const held = linked
      ? heldSource(route.destination, source, sources)
      : undefined

    let advice: OutputPart[] | undefined

    if (held) {
      advice = heldAdvice(held, flags)
    } else if (linked) {
      advice = copyPathDeleteAdvice(root, scope, route.destination)
    }

    return {
      ...route,
      removable: false,
      skip: held?.kind === 'own' ? held.reason : 'its recorded route changed',
      held,
      advice,
    }
  }

  destinations.add(route.requested, route.destination)

  const existing = backup ?? route.destination
  const entry = statRetiringSkillPath(existing)

  if (!entry) return

  if (!entry.isDirectory()) {
    return {
      ...route,
      removable: false,
      nonFolder: entry.isFile() ? 'file' : 'entry',
    }
  }

  const identity = fileIdentity(existing)

  const sameDirectory =
    route.identity !== undefined && route.identity === identity

  const held = heldSource(existing, source, sources)

  if (held) {
    return {
      ...route,
      removable: false,
      skip: held.kind === 'own' ? held.reason : undefined,
      held,
      advice: heldAdvice(held, flags),
    }
  }

  const advice = deleteAdvice(root, scope, route.destination)
  const unproven = unprovenCopy(local ? route : undefined, identity)

  const home = scope === 'user' ? root : undefined
  const removable = !unproven && checkObsolete(existing, pin, home, options)

  if (removable) return { ...route, removable, pin }

  let markerIssue: string | undefined

  try {
    markerIssue = nonFileMarkerMessage(
      route.destination,
      stat(join(existing, marker)),
    )
  } catch (error) {
    // A copy we already know to keep needs no access to its marker.
    if (!unproven || !isAccessDenied(error)) throw error
  }

  if (unproven) {
    return {
      ...route,
      removable,
      keepRecord: unproven === 'adopted' && sameDirectory,
      skip:
        unproven === 'adopted' ? 'it was adopted' : unprovenReasons[unproven],
      markerIssue,
      advice,
    }
  }

  if (!markerIssue && hasForeignMarker(existing, pin.source, home, options)) {
    return { ...route, removable, skip: foreignMarkerReason, advice }
  }

  return {
    ...route,
    removable,
    editedMarker:
      !markerIssue &&
      editedMarker(existing, pin, route.identity, home, options),
    pin,
    advice,
    markerIssue,
  }
}

function heldAdvice(
  held: HeldSource,
  flags: string | undefined,
): OutputPart[] | undefined {
  switch (held.kind) {
    case 'unpinned':
      return [' ', ...unpinnedSourceAdvice(held.sources, flags)]
    case 'selected':
      return [' ', knownSourceHoldText(held.match)]
    case 'own':
      return undefined
  }
}
