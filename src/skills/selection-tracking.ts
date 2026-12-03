import { physicalIfReadable } from './path-forms.ts'
import { type SkillRoute } from './routes.ts'
import { tryIdentity } from './retirement/index.ts'
import { type CheckedRouteTargets } from './changed-route-diagnostics.ts'

// Tracks denied copies, reported route pairs, skipped leftover copies and
// checked targets across the selection scan.
export function selectionTracker() {
  const deniedCopies = new Set<string>()
  const deniedIdentities = new Set<string>()
  const reportedRoutes = new Set<string>()
  const reportedLeftovers = new Set<string>()
  const reportedLeftoverIdentities = new Set<string>()

  const markPath = (
    paths: Set<string>,
    identities: Set<string>,
    path: string,
  ) => {
    paths.add(path)
    paths.add(physicalIfReadable(path))

    const identity = tryIdentity(path)

    if (identity !== undefined) identities.add(identity)
  }

  const markDenied = (path: string) =>
    markPath(deniedCopies, deniedIdentities, path)

  const recordOutcome = (
    route: SkillRoute,
    outcome: { reported: boolean; denied: boolean; skipLeftover?: boolean },
  ) => {
    if (outcome.reported || outcome.denied) {
      reportedRoutes.add(`${route.requested}\0${route.destination}`)
      markDenied(route.destination)
    }

    if (outcome.skipLeftover) {
      markPath(reportedLeftovers, reportedLeftoverIdentities, route.destination)
    }
  }

  return {
    deniedCopies,
    deniedIdentities,
    reportedRoutes,
    reportedLeftovers,
    reportedLeftoverIdentities,
    markDenied,
    recordOutcome,
  }
}

// Tracks the requested paths and destinations doctor actually checked for one
// skill so unrecordedTargetDiagnostics skips only targets already verified.
export function targetTracker() {
  const checkedRequested = new Set<string>()
  const checkedDestinations = new Set<string>()

  const recordChecked = (
    route: SkillRoute,
    checkedTargets: CheckedRouteTargets | undefined,
  ) => {
    if (checkedTargets !== undefined) {
      for (const requested of checkedTargets.requested)
        checkedRequested.add(requested)

      for (const destination of checkedTargets.destinations) {
        checkedDestinations.add(destination)
        checkedDestinations.add(physicalIfReadable(destination))
      }

      return
    }

    checkedRequested.add(route.requested)
    checkedDestinations.add(route.destination)
    checkedDestinations.add(physicalIfReadable(route.destination))
  }

  return { checkedRequested, checkedDestinations, recordChecked }
}
