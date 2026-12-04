import { type Diagnostic, renderLine } from '../output/index.ts'
import { type SkillRoute } from './routes.ts'
import {
  type PlanningStop,
  type TargetAdvice,
  targetStopOrigin,
} from './sync-advice.ts'

// A recorded route that doctor cannot decode or resolve. stopsSync tells
// whether sync checks that route. destination is the label of the recorded
// destination, which tells apart routes with one requested path.
export type FailedRouteEntry = {
  name: string
  routeKey?: string
  route?: SkillRoute
  destination: string
  stopsSync: boolean
  diagnostic: Diagnostic
}

// A route line that stops sync, for doctor to order with its other stops.
// name tells apart two routes with one requested path. planning is the stop
// a selection line reports for this route instead of the scan.
export type RouteStop = {
  file: string
  message: string
  name: string
  planning?: PlanningStop
  origin?: string
}

// Every route that stops sync, in the order sync reads them. A selection
// line that covers a route reports its stop in the route's place.
export function routeStops(
  entries: readonly FailedRouteEntry[],
  shown: readonly FailedRouteEntry[],
  found: readonly PlanningStop[],
): RouteStop[] {
  const checked = entries.filter(({ stopsSync }) => stopsSync)

  return checked.flatMap((entry): RouteStop[] => {
    const name = routeName(entry, checked)
    const origin = entry.route && targetStopOrigin(entry.route.requested)

    if (shown.includes(entry)) {
      const { file, message } = entry.diagnostic

      return [{ file, message: renderLine(message), name, origin }]
    }

    const planning = found.find(
      (stop) => stop.phase === 'route' && stop.routeKey === entry.routeKey,
    )

    if (planning === undefined) return []

    const { file, message } = planning

    return [
      {
        file,
        message: renderLine(message),
        name: file === entry.diagnostic.file ? name : file,
        planning,
        origin,
      },
    ]
  })
}

// The lines for failed recorded routes. A route sync never checks warns.
// Every other route line fails and reports its stop, and doctor orders it
// with the other stops. With a guidance plan, sync reads every route before
// it plans skills. Without one, the skill planner checks each skill's routes
// in selection order, and the route it rejects comes first.
// entries holds every failed route, and shown the ones this scan reports.
export function routeStopLines(
  entries: readonly FailedRouteEntry[],
  shown: readonly FailedRouteEntry[],
  targetAdvice: TargetAdvice,
  checksGuidance: boolean,
): Diagnostic[] {
  const { planStop, targetStop } = targetAdvice.stops
  const checked = entries.filter(({ stopsSync }) => stopsSync)

  const targeted = (entry: FailedRouteEntry) =>
    targetStop !== undefined &&
    (targetStop.file === entry.diagnostic.file ||
      targetStop.requested === entry.route?.requested)

  const planned = (entry: FailedRouteEntry) =>
    planStop !== undefined &&
    planStop.name === entry.name &&
    renderLine(entry.diagnostic.message) === planStop.cause

  const owner = checked.find(targeted) ?? checked.find(planned)

  return shown.map((entry) => {
    const { diagnostic } = entry

    if (!entry.stopsSync) return { ...diagnostic, ok: true, level: 'warn' }
    if (checksGuidance) return diagnostic

    if (entry === owner && targetStop !== undefined && targeted(entry)) {
      return targetAdvice.line(
        targetStop.requested,
        diagnostic.file,
        diagnostic.message,
        entry.name,
      )
    }

    return targetAdvice.stop({
      phase: 'route',
      name: entry.name,
      origin: entry.route && targetStopOrigin(entry.route.requested),
      file: diagnostic.file,
      message:
        entry === owner && planStop !== undefined
          ? planStop.message
          : diagnostic.message,
      display: routeName(entry, checked),
      ...(entry === owner ? { first: true as const } : {}),
    })
  })
}

// Names a route. Two routes with one requested path differ by their
// destination.
function routeName(
  entry: FailedRouteEntry,
  others: readonly FailedRouteEntry[],
): string {
  const { file } = entry.diagnostic

  const shared = others.some(
    (other) => other !== entry && other.diagnostic.file === file,
  )

  return shared ? `${file} (destination ${entry.destination})` : file
}
