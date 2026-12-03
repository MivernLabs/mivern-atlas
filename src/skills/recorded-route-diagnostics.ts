import { basename, dirname, join } from 'node:path'
import { type Diagnostic } from '../output/index.ts'
import { type PathValue, UnsafeDestination, stat } from '../files/index.ts'
import { coverSkillDirs } from '../hosts/index.ts'
import { errorMessage } from '../errors/index.ts'
import {
  type InstallPath,
  type SkillHost,
  type SkillScope,
  type migrateSkillState,
  installRecords,
  matchingPin,
} from './state/index.ts'
import {
  type SkillRoute,
  decodeRoute,
  hostUsesRoute,
  skillRoute,
} from './routes.ts'
import { syncHosts } from './sync-hosts.ts'
import { recordedRouteForms, recordedSkillEntries } from './protected-paths.ts'
import { physicalIfReadable } from './path-forms.ts'
import { tryIdentity } from './retirement/index.ts'

type FailedRouteEntry = {
  routeKey?: string
  route?: SkillRoute
  diagnostic: Diagnostic
}

// Runs the same route decoding and resolution that sync's guidance check runs
// on every recorded route, independent of which host folders the leftover scan
// can list. Callers read stopsSync before selectionDiagnostics so retirement
// advice defers only when sync checks the failing route and stops on it, then
// call report to skip routes that selectionDiagnostics already failed.
export function scanRecordedRoutes(options: {
  root: PathValue
  scope: SkillScope
  checksGuidance: boolean
  active?: SkillHost[]
  state: ReturnType<typeof migrateSkillState>
  stoppedRoutes: readonly SkillRoute[]
  label: (file: string) => string
}): {
  stopsSync: boolean
  report: (reportedRoutes: ReadonlySet<string>) => {
    diagnostics: Diagnostic[]
    failedCopies: Set<string>
    failedIdentities: Set<string>
  }
} {
  const { root, scope, checksGuidance, active, state, stoppedRoutes, label } =
    options

  const entries: FailedRouteEntry[] = []
  const seenRecords = new Set<string>()
  const seenRoutes = new Set<string>()
  let stopsSync = false

  const isStopped = (route: SkillRoute) =>
    stoppedRoutes.some(
      ({ requested, destination }) =>
        requested === route.requested && destination === route.destination,
    )

  const routeStopsSync = (
    name: string,
    record: InstallPath,
    route?: SkillRoute,
  ): boolean => {
    if (checksGuidance) return true

    if (!Object.hasOwn(state.selections, name)) return false

    const selection = state.selections[name]!
    const pin = matchingPin(state, name, selection)

    if (!pin) return false

    const planned = syncHosts({
      name,
      selection,
      installs: installRecords(state, name),
      active,
      profile: false,
    })

    // Both skipped and active selections decode pin.paths in sync.
    if (route === undefined) return true

    try {
      stat(route.destination)
    } catch {
      return true
    }

    // Skipped selections only stat each route's destination in sync.
    if (planned.skip !== undefined) return false

    // Live targets resolve route.requested during planInstall.
    if (
      coverSkillDirs(planned.hosts, scope).includes(dirname(record.requested))
    )
      return true

    // Unhosted retiring routes only stat route.destination in planRetirement.
    if (
      planned.machineHosts !== undefined &&
      !hostUsesRoute(root, route, planned.machineHosts)
    )
      return false

    // Hosted retiring routes resolve route.requested in obsoleteRouteAvailable,
    // which ignores UnsafeDestination and ENOTDIR.
    try {
      skillRoute(root, scope, route.requested)

      return false
    } catch (error) {
      return !(
        error instanceof UnsafeDestination ||
        (error as NodeJS.ErrnoException).code === 'ENOTDIR'
      )
    }
  }

  for (const { name, record } of recordedSkillEntries(state)) {
    const recordKey = `${name}\0${record.requested}\0${record.destination}`

    if (seenRecords.has(recordKey)) continue

    seenRecords.add(recordKey)

    let route: SkillRoute

    try {
      route = decodeRoute(root, scope, name, record)
    } catch (error) {
      if (routeStopsSync(name, record)) stopsSync = true

      entries.push({
        diagnostic: {
          ok: false,
          level: 'fail',
          file: label(join(root.written, record.requested)),
          message: errorMessage(error),
        },
      })

      continue
    }

    const routeKey = `${route.requested}\0${route.destination}`

    if (seenRoutes.has(routeKey) || isStopped(route)) continue

    seenRoutes.add(routeKey)

    try {
      recordedRouteForms(route)
    } catch (error) {
      if (routeStopsSync(name, record, route)) stopsSync = true

      entries.push({
        routeKey,
        route,
        diagnostic: {
          ok: false,
          level: 'fail',
          file: label(route.requested),
          message: errorMessage(error),
        },
      })
    }
  }

  const report = (reportedRoutes: ReadonlySet<string>) => {
    const diagnostics: Diagnostic[] = []
    const failedCopies = new Set<string>()
    const failedIdentities = new Set<string>()

    for (const entry of entries) {
      if (entry.routeKey !== undefined && reportedRoutes.has(entry.routeKey))
        continue

      diagnostics.push(entry.diagnostic)

      if (!entry.route) continue

      for (const path of [entry.route.requested, entry.route.destination]) {
        failedCopies.add(path)
        const parent = dirname(path)

        failedCopies.add(join(physicalIfReadable(parent), basename(path)))

        const identity = tryIdentity(path)

        if (identity !== undefined) failedIdentities.add(identity)
      }
    }

    return { diagnostics, failedCopies, failedIdentities }
  }

  return { stopsSync, report }
}
