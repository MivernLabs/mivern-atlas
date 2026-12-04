import { join } from 'node:path'
import { type CommandScope } from '../../output/index.ts'
import { type PathValue, type DestinationPlan } from '../../files/index.ts'
import { type SkillRoute, recordRoute } from '../routes.ts'
import { type CopyPin, withPinFiles } from '../ownership.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillSelection,
  type SkillHost,
  type SkillPin,
  type Skill,
} from '../state/index.ts'
import { type Recovery } from '../recovery/index.ts'
import { planRoute } from '../route-plan-error.ts'
import { sourceFolder, locateSource } from '../sources.ts'
import { type SourceFolders } from '../source-holders.ts'
import {
  type ObsoleteCopy,
  copyPin,
  publicationCandidate,
  planRetirement,
} from './retire.ts'

// It reads the options object planInstall received, so it sees the same
// values planInstall reads.
export function planRetirements(
  options: {
    root: PathValue
    scope: SkillScope
    name: string
    flags: string | undefined
    previous: SkillPin | undefined
    sha256: string
    skill: Skill
    installs?: InstallPath[]
    recoveries: Recovery[]
    destinations: DestinationPlan
    machineHosts?: SkillHost[]
    legacySource?: string
    catalogRoot?: string
    moved?: ReadonlyMap<string, string> | undefined
    sources?: SourceFolders
  },
  planned: {
    recorded: (SkillRoute & InstallPath)[]
    items: SkillRoute[]
  },
): { obsolete: ObsoleteCopy[]; paths: InstallPath[] } {
  const {
    root,
    scope,
    name,
    flags,
    previous,
    recoveries,
    destinations,
    machineHosts,
    legacySource,
    catalogRoot,
  } = options

  const { recorded, items } = planned

  const user = scope === 'user'
  const obsolete: ObsoleteCopy[] = []
  const paths: InstallPath[] = []

  // Only this machine's records, or its own interrupted publications, may stay
  // as install records for a copy no host on this machine uses.
  const local = (route: InstallPath) =>
    options.installs?.some(
      ({ requested, destination }) =>
        requested === route.requested && destination === route.destination,
    ) ?? false

  const routeKey = ({ requested, destination }: SkillRoute) =>
    `${requested}\0${destination}`

  const candidates = new Map<
    string,
    { route: SkillRoute & InstallPath; pin: CopyPin; local: boolean }
  >(
    (previous?.paths ?? []).map((path, index) => [
      routeKey(recorded[index]!),
      {
        route: recorded[index]!,
        pin: withPinFiles(copyPin(previous!, path), options),
        local: local(path),
      },
    ]),
  )

  for (const recovery of recoveries) {
    if (recovery.transaction.name !== name) continue

    const candidate = publicationCandidate(recovery)

    if (candidate)
      candidates.set(routeKey(candidate.route), { ...candidate, local: true })
  }

  const reserved = new Set<string>()
  const removals = new Map<string, ObsoleteCopy>()

  const retirementDestinations = {
    add(requested: string, destination: string) {
      if (reserved.has(destination)) return

      destinations.add(requested, destination)
      reserved.add(destination)
    },
  }

  for (const { route, pin, local } of candidates.values()) {
    if (items.some(({ destination }) => destination === route.destination))
      continue

    const backup = recoveries.find(
      (entry) => entry.route.destination === route.destination,
    )?.backup

    const retired = planRoute(route.requested, () =>
      planRetirement({
        root,
        scope,
        name,
        flags,
        route,
        pin,
        destinations: retirementDestinations,
        machineHosts,
        local,
        source: sourceFolder(pin.source, (path) =>
          locateSource(root.written, root, user, path),
        ),
        sources: options.sources,
        backup,
        legacySource,
        catalogRoot,
        moved: options.moved,
      }),
    )

    if (!retired) continue

    if (retired.keepRecord) {
      paths.push({
        ...recordRoute(root, route),
        identity: route.identity,
        adopted: route.adopted,
        sha256: pin.sha256,
        revision: pin.revision,
      })
    }

    if (retired.removable && !removals.has(retired.destination))
      removals.set(retired.destination, retired)

    obsolete.push(retired)
  }

  // Different recorded routes can reach one copy. Keep route warnings, but
  // plan just one removal and drop all receipts for the copy it removes.
  return {
    obsolete: obsolete.filter((copy) => {
      if (copy.changedRoute || !removals.has(copy.destination)) return true

      return removals.get(copy.destination) === copy
    }),
    paths: paths.filter(
      (path) => !removals.has(join(root.resolved, path.destination)),
    ),
  }
}

// An interrupted publication can leave a copy for a skill the user has since
// deselected. Apply the same retirement checks as for recorded installs.
export function planRetiredPublications(options: {
  root: PathValue
  command: CommandScope
  recoveries: Recovery[]
  selections: Record<string, SkillSelection>
  destinations: DestinationPlan
  machineHosts?: SkillHost[]
  sources: SourceFolders
}): ObsoleteCopy[] {
  const {
    root,
    command,
    recoveries,
    selections,
    destinations,
    machineHosts,
    sources,
  } = options

  return recoveries.flatMap((entry) => {
    const { name } = entry.transaction

    if (Object.hasOwn(selections, name)) return []

    const candidate = publicationCandidate(entry)

    if (!candidate) return []

    const retired = planRoute(candidate.route.requested, () =>
      planRetirement({
        root,
        ...command,
        name,
        ...candidate,
        destinations,
        machineHosts,
        sources,
      }),
    )

    return retired ? [retired] : []
  })
}
