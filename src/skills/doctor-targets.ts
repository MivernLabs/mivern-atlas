import { type SkillState } from './state/index.ts'
import { runDoctorSyncPlan } from './doctor-plan.ts'
import { skillPlanStopFile, targetDiagnostics } from './sync-advice.ts'

export async function planDoctorTargets(
  options: Omit<
    Parameters<typeof runDoctorSyncPlan>[0],
    'lockLabel' | 'manifestLabel' | 'label'
  > & {
    ledger: SkillState
    label: (file: string) => string
    recordedStop?: string
    recordStops: boolean
  },
) {
  const { ledger, label, syncPlan, syncStops, recordStops, recordedStop } =
    options

  const { overlap, loadStop, targetStop, planStop, diagnostics } =
    await runDoctorSyncPlan({
      ...options,
      lockLabel: label(ledger.lock),
      manifestLabel: label(ledger.manifest),
    })

  // Sync's guidance plan stopped on a journal record or recorded route,
  // before skill planning. earlierFile tells target lines that another stop
  // comes first, so they leave out the step to rerun sync. A journal whose
  // recovery stops sync comes after the recorded routes.
  const pathsStopped =
    syncPlan.kind === 'stopped' && skillPlanStopFile(syncPlan) === undefined

  const routeFirst = pathsStopped && !recordStops

  const earlierFile =
    skillPlanStopFile(syncPlan) ??
    (routeFirst ||
    (targetStop === undefined && !syncStops && loadStop.length === 0)
      ? recordedStop
      : undefined)

  const targetAdvice = targetDiagnostics({
    syncStops,
    earlierFile,
    loadStop,
    targetStop,
    planStop,
  })

  // Sync's own planning step names these skills that fail to load first.
  for (const { ok, file, message, recovery } of diagnostics)
    if (!ok)
      targetAdvice.found.push({
        phase: 'load',
        file,
        message,
        first: true,
        ...(recovery && { recovery }),
      })

  return {
    overlap,
    diagnostics,
    guidanceStop: pathsStopped ? recordedStop : undefined,
    targetAdvice,
  }
}
