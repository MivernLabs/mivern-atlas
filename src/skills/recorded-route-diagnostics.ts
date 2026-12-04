import { basename, dirname, join } from 'node:path'
import { type Diagnostic, type OutputLine } from '../output/index.ts'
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
import { type RetirementCheck, tryIdentity } from './retirement/index.ts'
import { type TargetAdvice } from './sync-advice.ts'
import {
  type FailedRouteEntry,
  type RouteStop,
  routeStopLines,
  routeStops,
} from './route-stop-line.ts'

// Runs the same route decoding and resolution that sync's guidance check runs
// on every recorded route, independent of which host folders the leftover scan
// can list. Callers read stopFile before selectionDiagnostics so retirement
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
  stopFile: string | undefined
  report: (
    reportedRoutes: ReadonlySet<string>,
    targetAdvice: TargetAdvice,
  ) => {
    diagnostics: Diagnostic[]
    failedCopies: Set<string>
    failedIdentities: Set<string>
    // With a guidance plan, each route line that stops sync, in the order
    // sync reads the routes. Doctor orders these with its other stops.
    stops: RouteStop[]
  }
} {
  const { root, scope, checksGuidance, active, state, stoppedRoutes, label } =
    options

  const entries: FailedRouteEntry[] = []
  const seenRecords = new Set<string>()
  const seenRoutes = new Set<string>()
  let stopFile: string | undefined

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
      const file = label(join(root.written, record.requested))

      const stopsSync = routeStopsSync(name, record)

      if (stopsSync) stopFile ??= file

      entries.push({
        name,
        destination: label(join(root.written, record.destination)),
        stopsSync,
        diagnostic: {
          ok: false,
          level: 'fail',
          file,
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
      const file = label(route.requested)

      const stopsSync = routeStopsSync(name, record, route)

      if (stopsSync) stopFile ??= file

      entries.push({
        name,
        routeKey,
        route,
        destination: label(route.destination),
        stopsSync,
        diagnostic: {
          ok: false,
          level: 'fail',
          file,
          message: errorMessage(error),
        },
      })
    }
  }

  const report = (
    reportedRoutes: ReadonlySet<string>,
    targetAdvice: TargetAdvice,
  ) => {
    const diagnostics: Diagnostic[] = []
    const failedCopies = new Set<string>()
    const failedIdentities = new Set<string>()

    // A selection line already reports a route it covers.
    const shown = entries.filter(
      ({ routeKey }) => routeKey === undefined || !reportedRoutes.has(routeKey),
    )

    const lines = routeStopLines(entries, shown, targetAdvice, checksGuidance)

    for (const [index, entry] of shown.entries()) {
      diagnostics.push(lines[index]!)

      // Without a guidance check, sync never reads a route that no skill
      // plan checks, so the leftover scan still checks that copy.
      if (!entry.route || (!checksGuidance && !entry.stopsSync)) continue

      for (const path of [entry.route.requested, entry.route.destination]) {
        failedCopies.add(path)
        const parent = dirname(path)

        failedCopies.add(join(physicalIfReadable(parent), basename(path)))

        const identity = tryIdentity(path)

        if (identity !== undefined) failedIdentities.add(identity)
      }
    }

    const stops = checksGuidance
      ? routeStops(entries, shown, targetAdvice.found)
      : []

    return { diagnostics, failedCopies, failedIdentities, stops }
  }

  return { stopFile, report }
}

export function failLine(file: string, message: OutputLine): Diagnostic[] {
  return [{ ok: false, level: 'fail', file, message }]
}

// A selected copy whose recorded route sync cannot resolve stops sync. The
// line reports that stop, and doctor orders it with the other stops. Sync
// resolves every recorded route only for its guidance check, so without
// one the copy's install or retirement check reports the failure instead.
export function recordedRouteFailure(options: {
  route: SkillRoute
  file: string
  name: string
  checksGuidance: boolean
  retirement: RetirementCheck
}): { lines: Diagnostic[]; readable: false; denied: true } | undefined {
  const { route, file, name, checksGuidance, retirement } = options

  if (!checksGuidance) return undefined

  try {
    recordedRouteForms(route)
  } catch (routeError) {
    const message = errorMessage(routeError)
    const routeKey = `${route.requested}\0${route.destination}`

    const line = retirement.targetAdvice.stop({
      phase: 'route',
      name,
      routeKey,
      file,
      message,
    })

    return { lines: [line], readable: false, denied: true }
  }
}
