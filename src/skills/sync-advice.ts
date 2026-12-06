import { basename, dirname, join } from 'node:path'
import {
  type Diagnostic,
  type DiagnosticRecovery,
  type OutputLine,
  type OutputPart,
  mark,
  outputParts,
  scopedCommandParts,
} from '../output/index.ts'
import { type DoctorSyncPlan, type SkillSyncPlan } from './doctor-plan.ts'
import { isUnsearchableFolder } from './retirement/host-folders.ts'

export type SyncStops = {
  syncStops: boolean
  earlierFile?: string
  loadStop?: readonly string[]
  targetStop?: DoctorSyncPlan['targetStop']
  planStop?: DoctorSyncPlan['planStop']
}

// Sync changes no skill file, journal or record while any selected skill
// fails to load or to plan its install. Doctor qualifies the advice it gives
// about changes sync would make, including when an uncached GitHub skill
// cannot be loaded offline.
export function failedSkillNote(separator = ' '): OutputPart[] {
  return [
    separator,
    mark('command', 'atlas sync'),
    ' changes no skill while a selected skill fails to load or to plan its install.',
  ]
}

export function afterRecordStop(): OutputPart[] {
  return [
    mark('command', 'atlas sync'),
    ' stops on another record. After you fix that record, ',
  ]
}

// earlier is the stop sync reaches before the effect a line describes.
export function afterStop(earlier: string | undefined): OutputPart[] {
  if (earlier === undefined) return []

  return [
    mark('command', 'atlas sync'),
    ' stops at ',
    mark('path', earlier),
    ' first. After you fix it, ',
  ]
}

export function conditionalTargetAdvice(
  message: OutputLine,
  earlier: string,
): OutputPart[] {
  return [
    ...afterStop(earlier),
    mark('command', 'atlas sync'),
    ' stops here. ',
    ...outputParts(message),
  ]
}

// The stops sync reaches before the advice of a doctor line applies. Sync
// changes skills only after it plans every one, so last, the last stop
// doctor finds, comes just before those changes. A step the user takes
// before sync plans skills, such as restoring a pin, waits only on the stops
// before skill planning, and beforePlanning is the last of them.
export type EarlierStops = { last?: string; beforePlanning?: string }

// A doctor line whose advice depends on the stops before it. advice builds
// the message for those stops, and message is the advice when nothing stops
// sync.
export type AdviceLine = Diagnostic & {
  advice?: (earlier: EarlierStops) => OutputLine
}

export function adviceLine(
  line: Omit<Diagnostic, 'message'>,
  build: (earlier: EarlierStops) => OutputLine,
): AdviceLine {
  return { ...line, message: build({}), advice: build }
}

// A skill planning line that stops sync. phase orders it among the others:
// a skill that fails to load, then for each skill in selection order its
// routes, its targets and its retirements. first marks the stop that sync's
// own planning step names. display is what a later line calls it, when the
// file alone is not enough. routeKey names the recorded route a route stop
// covers.
export type PlanningStop = {
  phase: 'load' | 'route' | 'plan' | 'retire'
  name?: string
  routeKey?: string
  origin?: string
  file: string
  message: OutputLine
  display?: string
  first?: true
  recovery?: DiagnosticRecovery
}

// Skill planning lines report stops and never name an earlier stop
// themselves. Doctor orders every stop and names the one before each.
export type TargetAdvice = {
  stops: SyncStops
  conditional: boolean
  found: PlanningStop[]
  line: (
    requested: string,
    file: string,
    content: OutputLine | Pick<Diagnostic, 'message' | 'recovery'>,
    name?: string,
  ) => Diagnostic
  retirement: (
    requested: string,
    file: string,
    message: OutputLine,
    name: string,
  ) => Diagnostic
  stop: (stop: PlanningStop) => Diagnostic
  unreported: (label: (file: string) => string) => Diagnostic[]
}

export function skillPlanStopFile(plan: SkillSyncPlan): string | undefined {
  if (plan.kind === 'overlap') return plan.diagnostic.file
  if (plan.kind === 'stopped') return plan.file ?? plan.diagnostic?.file
}

// One access change clears the stops for every skill in this host folder.
export function targetStopOrigin(requested: string): string | undefined {
  const host = dirname(requested)

  return isUnsearchableFolder(host) ? host : undefined
}

export function targetDiagnostics(stops: SyncStops): TargetAdvice {
  let reported = false
  const { targetStop } = stops
  const found: PlanningStop[] = []

  const conditional = Boolean(
    stops.earlierFile ||
    stops.syncStops ||
    stops.loadStop?.length ||
    targetStop,
  )

  const stop = (planning: PlanningStop): Diagnostic => {
    found.push(planning)

    return {
      ok: false,
      level: 'fail',
      file: planning.file,
      message: planning.message,
      ...(planning.recovery && { recovery: planning.recovery }),
    }
  }

  // A line for sync's own first stop gives sync's message.
  const planned = (
    phase: 'plan' | 'retire',
    requested: string,
    line: Pick<Diagnostic, 'file' | 'message' | 'recovery'> & { name: string },
  ): Diagnostic => {
    const origin = targetStopOrigin(requested)

    if (targetStop?.requested !== requested)
      return stop({ phase, ...line, origin })

    reported = true

    return stop({
      phase,
      file: line.file,
      origin,
      name: targetStop.name ?? line.name,
      message: targetStop.message,
      ...(targetStop.recovery && { recovery: targetStop.recovery }),
      first: true,
    })
  }

  return {
    line: (requested, file, content, name = basename(requested)) => {
      const parts =
        typeof content === 'object' && 'message' in content
          ? content
          : { message: content }

      return planned('plan', requested, { file, name, ...parts })
    },
    retirement: (requested, file, message, name) =>
      planned('retire', requested, { file, message, name }),
    stop,
    unreported(label: (file: string) => string): Diagnostic[] {
      if (targetStop === undefined || reported) return []

      return [
        stop({
          phase: 'plan',
          name: targetStop.name ?? basename(targetStop.requested),
          file: label(
            targetStop.markerPath ?? join(targetStop.requested, 'SKILL.md'),
          ),
          message: targetStop.message,
          ...(targetStop.recovery && { recovery: targetStop.recovery }),
          first: true,
        }),
      ]
    },
    conditional,
    stops,
    found,
  }
}

// What sync does once it plans a retirement that the skill's own target
// blocks. Without an earlier stop, the line names the blocking target.
// flags are the scope flags of the doctor command. A step pasted without
// --home would act on the default home.
export function blockedRetirementAdvice(options: {
  earlier: string | undefined
  effect: string
  reason: string
  flags: string | undefined
  next?: OutputPart[]
}): OutputPart[] {
  const { earlier, effect, reason, flags, next } = options
  const sentence = reason.endsWith('.') ? reason : `${reason}.`
  const then = next ? [' ', ...next] : []

  if (earlier !== undefined) {
    return [
      ...afterStop(earlier),
      ...scopedCommandParts('atlas sync', flags),
      ` ${effect}.`,
      ...then,
      ...failedSkillNote(),
    ]
  }

  return [
    mark('command', 'atlas sync'),
    ` stops before it ${effect}. ${sentence}`,
    ...(next
      ? then
      : [' Then run ', ...scopedCommandParts('atlas sync', flags), '.']),
    ...failedSkillNote(),
  ]
}

// What the next sync does, as a step with the scope flags of the doctor
// command.
export function syncEffect(options: {
  earlier: string | undefined
  effect: string
  flags: string | undefined
}): OutputPart[] {
  const { earlier, effect, flags } = options

  return [
    ...afterStop(earlier),
    ...scopedCommandParts('atlas sync', flags),
    ` ${effect}`,
    ...failedSkillNote(),
  ]
}
