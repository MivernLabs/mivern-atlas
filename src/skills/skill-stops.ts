import { type DiagnosticRecovery, renderLine } from '../output/index.ts'
import { type JournalStopLine } from './journal-stops.ts'
import { type RouteStop } from './route-stop-line.ts'
import { type PlanningStop } from './sync-advice.ts'

// A line that stops sync, with the stage of sync that reaches it. message is
// the line's message. cause is the stop alone, for a line that names an
// earlier stop. name is what a later line calls this stop.
export type SkillStop = {
  stage: 'journal-access' | 'skill-paths' | 'recovery' | 'planning'
  file: string
  message: string
  cause?: string
  name?: string
  origin?: string
  recovery?: DiagnosticRecovery | undefined
}

// Every stop that skill doctor reports, in the order sync reaches it:
// - read access to the journals, before sync takes the locks;
// - with a guidance plan, the journal records and then the recorded routes,
//   which that plan reads before it plans guidance;
// - the journals sync checks while it plans recovery;
// - skill planning: the stop sync's own planning step names, a skill that
//   fails to load, then for each skill in selection order its routes, its
//   targets and its retirements.
// routes holds every recorded route that stops sync in sync's order,
// including the route stops a selection line reports.
// pathsCause is sync's message when reading the protected paths stops its
// guidance plan. That read also resolves each journal's route.
export function skillStops(options: {
  journals: readonly JournalStopLine[]
  routes: readonly RouteStop[]
  planning: readonly PlanningStop[]
  selections: readonly string[]
  checksGuidance: boolean
  pathsCause: string | undefined
}): SkillStop[] {
  const { journals, routes, planning, selections, checksGuidance, pathsCause } =
    options

  const journalStops = journals.map(
    ({ kind, file, message, cause }): SkillStop => ({
      stage:
        kind === 'access'
          ? 'journal-access'
          : checksGuidance && (kind === 'record' || cause === pathsCause)
            ? 'skill-paths'
            : 'recovery',
      file,
      message,
      cause,
    }),
  )

  // With a guidance plan, sync reads every recorded route before it plans
  // skills, so a route stop belongs with the recorded routes.
  const reading = (stop: PlanningStop) =>
    stop.phase === 'route' && checksGuidance

  const covered = new Set(routes.flatMap(({ planning }) => planning ?? []))

  const routeStops = [
    ...routes,
    ...planning
      .filter((stop) => reading(stop) && !covered.has(stop))
      .map(planningRoute),
  ].map(({ file, message, name, origin }): SkillStop => ({
    stage: 'skill-paths',
    file,
    message,
    name,
    origin,
  }))

  const rank = (stop: PlanningStop) => {
    if (stop.first) return -2
    if (stop.phase === 'load') return -1

    const index = stop.name === undefined ? -1 : selections.indexOf(stop.name)

    return index < 0 ? selections.length : index
  }

  const step = { load: 0, route: 0, plan: 1, retire: 2 }

  const planningStops = planning
    .filter((stop) => !reading(stop))
    .map((stop, index) => ({ stop, index }))
    .sort(
      (a, b) =>
        rank(a.stop) - rank(b.stop) ||
        step[a.stop.phase] - step[b.stop.phase] ||
        a.index - b.index,
    )
    .map(({ stop }): SkillStop => ({
      stage: 'planning',
      ...planningRoute(stop),
      recovery: stop.recovery,
    }))

  return [...journalStops, ...routeStops, ...planningStops]
}

function planningRoute(stop: PlanningStop): RouteStop {
  return {
    file: stop.file,
    message: renderLine(stop.message),
    name: stop.display ?? stop.file,
    origin: stop.origin,
  }
}
