import {
  type Diagnostic,
  type OutputLine,
  renderLine,
} from '../../output/index.ts'
import { type AdviceLine, type SkillSyncPlan } from '../../skills/index.ts'
import {
  type Stop,
  defer,
  stopCauseKey,
  stopOf,
  withoutAdvice,
} from './stop-lines.ts'

// The checks atlas sync runs, in the order src/project/sync.ts runs them:
// - setup: .atlas and its state paths;
// - access: read access to project atlas.json and atlas.lock.json;
// - rules: atlas.json, then the root and each scope rule folder;
// - skill-files: the skill manifest, lock and install records;
// - profile: personal atlas.json;
// - journal-access: read access to the journal folders and records;
// - write-lock: .write-lock, then .skill-write-lock;
// - guidance-inputs: atlas.lock.json contents, root packs, then scoped packs;
// - skill-paths: the journal records, then the recorded skill routes;
// - guidance-plan: sync's own guidance plan;
// - guidance-legacy, guidance-root and guidance-targets: the legacy
//   .atlas/AGENTS.md, then a root and then a scoped guidance file or folder
//   that doctor finds sync cannot plan, which stand in for sync's plan when
//   doctor cannot run it;
// - recovery: the journals sync checks while it plans skills;
// - planning: the skill loads, routes and targets sync checks after them.
const stages = [
  'setup',
  'access',
  'rules',
  'skill-files',
  'profile',
  'journal-access',
  'write-lock',
  'guidance-inputs',
  'skill-paths',
  'guidance-plan',
  'guidance-legacy',
  'guidance-root',
  'guidance-targets',
  'recovery',
  'planning',
] as const

// Doctor's own guidance file checks, which sync's plan replaces once it runs.
const guidanceChecks: readonly SyncStage[] = [
  'guidance-legacy',
  'guidance-root',
  'guidance-targets',
]

export type SyncStage = (typeof stages)[number]

// Doctor records each item sync would stop on, in any order. Sync stops on
// the first item of the earliest stage, so doctor fails only that item.
export class SyncStops {
  readonly #stops = new Map<SyncStage, Stop[]>()
  #planReached = false

  stop(
    stage: SyncStage,
    file: string,
    message?: OutputLine,
    details: Pick<Stop, 'cause' | 'name' | 'origin' | 'recovery'> = {},
  ): void {
    const { cause, name, origin, recovery } = details
    const stops = this.#stops.get(stage) ?? []
    const shown = message === undefined ? undefined : renderLine(message)

    // A check that names the file alone does not add a second stop.
    const known = stops.find(
      (item) =>
        item.file === file &&
        (item.message === undefined ||
          shown === undefined ||
          stopCauseKey(item.message, item.recovery) ===
            stopCauseKey(shown, recovery)),
    )

    if (known === undefined) {
      this.#stops.set(stage, [
        ...stops,
        { stage, file, message: shown, cause, name, origin, recovery },
      ])

      return
    }

    if (known.message === undefined && shown !== undefined) {
      known.message = shown
      known.cause = cause
      known.recovery = recovery
    }
  }

  stopsAt(stage: SyncStage): boolean {
    return this.#stops.has(stage)
  }

  // Records the line that reports where sync's own guidance plan stopped.
  // Once that plan reaches the guidance files, it decides which guidance file
  // sync stops on first. A plan that stops on a journal or recorded skill
  // route names no file, and skill doctor reports that stop.
  planned(plan: SkillSyncPlan, file: string | undefined): void {
    if (file !== undefined) this.stop('guidance-plan', file)

    this.#planReached =
      plan.kind === 'ready' || plan.kind === 'overlap' || file !== undefined
  }

  // Sync reaches skill planning only when nothing stops it earlier. Skill
  // doctor finds the journal and recorded route stops itself, so only the
  // stops before them gate skill planning here.
  skillPlan(plan: SkillSyncPlan): SkillSyncPlan {
    const first = this.#firstOf(stages.slice(0, stages.indexOf('skill-paths')))

    return first === undefined ? plan : { kind: 'stopped', file: first.file }
  }

  // The line for the first stop keeps failing. A later failed line with the
  // same cause repeats that failure, and sync passes it once the first stop
  // is fixed, so doctor drops it. A failed line for a later stop becomes a
  // warning that names the stop sync reaches just before it. Any other failed
  // skill line names the last stop before skill planning, unless the first
  // stop is a journal or recorded route, which skill doctor orders itself.
  // Lines that sync repairs, such as stale guidance or a stale lock, keep
  // their advice. A skill line whose advice depends on earlier stops gets
  // the last stop, and the last stop before skill planning.
  settle(guidance: Diagnostic[], skills: AdviceLine[]): Diagnostic[] {
    // A stop that no shown line reports cannot be named, and the first stop
    // is the first one a line reports.
    const lines = [...guidance, ...skills]

    const reported = (stop: Stop) =>
      lines.some((item) => stopOf(item, [stop]) === stop)

    const first = this.#firstOf(stages, reported) ?? this.#firstOf(stages)

    if (first === undefined) return lines.map(withoutAdvice)

    // A later stop with an earlier stop's cause or origin has the same
    // cause, which one fix clears, as for one folder that two skills need.
    // Doctor drops its line, and the chain skips it.
    const chain: Stop[] = []
    const repeats: Stop[] = []
    const causes = new Set<string>()

    for (const stop of this.#chain()) {
      if (stop !== first && !reported(stop)) continue

      const message =
        stop.message === undefined
          ? undefined
          : stopCauseKey(stop.message, stop.recovery)

      const keys = [message, stop.origin].filter((key) => key !== undefined)

      if (keys.some((key) => causes.has(key))) {
        repeats.push(stop)
        continue
      }

      for (const key of keys) causes.add(key)

      chain.push(stop)
    }

    const firstLine = [...guidance, ...skills].find(
      (item) => !item.ok && stopOf(item, [first]) === first,
    )

    const cause =
      firstLine &&
      stopCauseKey(renderLine(firstLine.message), firstLine.recovery)

    // Skill doctor reports its own stops, so a skill line that is no stop
    // names the last stop sync reaches before skill planning.
    const skillsOrdered =
      first.stage === 'skill-paths' ||
      first.stage === 'recovery' ||
      first.stage === 'planning'

    const settled: Diagnostic[] = []
    const seen = new Set<string>()

    // Two checks can report the same failure on the same file.
    const repeated = (file: string, message: string) => {
      const key = `${file}\0${message}`

      if (seen.has(key)) return true

      seen.add(key)

      return false
    }

    const last = chain.at(-1) ?? first

    const beforePlanning = chain.findLast(
      ({ stage }) => stages.indexOf(stage) < stages.indexOf('planning'),
    )

    const earlier = {
      last: last.name ?? last.file,
      beforePlanning:
        beforePlanning && (beforePlanning.name ?? beforePlanning.file),
    }

    const settle = (
      item: AdviceLine,
      skill: boolean,
    ): Diagnostic | undefined => {
      if (item.advice !== undefined) {
        return {
          ...withoutAdvice(item),
          message: item.advice(earlier),
        }
      }

      if (item.ok || item === firstLine) return item

      const message = stopCauseKey(renderLine(item.message), item.recovery)

      if (message === cause || repeated(item.file, message)) return undefined
      if (stopOf(item, repeats) !== undefined) return undefined

      const stop = stopOf(item, chain)

      if (stop !== undefined)
        return stop === first
          ? item
          : defer(item, chain[chain.indexOf(stop) - 1] ?? first, stop)

      if (stopOf(item, this.#all()) !== undefined) return defer(item, first)
      if (!skill || skillsOrdered) return item

      return defer(item, last)
    }

    for (const item of guidance) {
      const line = settle(item, false)

      if (line !== undefined) settled.push(line)
    }

    for (const item of skills) {
      const line = settle(item, true)

      if (line !== undefined) settled.push(line)
    }

    return settled
  }

  // Every stop in sync's order, once each. Once sync's own plan passes the
  // guidance files, doctor's own guidance file checks find no stop that sync
  // makes. A file that sync's plan names is that plan's stop.
  #chain(): Stop[] {
    const passed = this.#planReached && !this.stopsAt('guidance-plan')

    const planned = new Set(
      (this.#stops.get('guidance-plan') ?? []).map(({ file }) => file),
    )

    return stages.flatMap((stage) => {
      const stops = this.#stops.get(stage) ?? []

      if (!guidanceChecks.includes(stage)) return stops
      if (passed) return []

      return stops.filter(({ file }) => !planned.has(file))
    })
  }

  #all(): Stop[] {
    return stages.flatMap((stage) => this.#stops.get(stage) ?? [])
  }

  // Once sync's own plan reaches the guidance files, it names the guidance
  // file sync stops on first, so doctor's own file checks only add later
  // stops.
  #firstOf(
    list: readonly SyncStage[],
    reported: (stop: Stop) => boolean = () => true,
  ): Stop | undefined {
    for (const stage of list) {
      if (guidanceChecks.includes(stage) && this.#planReached) continue

      const stop = (this.#stops.get(stage) ?? []).find(reported)

      if (stop !== undefined) return stop
    }
  }
}
