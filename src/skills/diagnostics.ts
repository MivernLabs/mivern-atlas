import { type CommandScope, type Diagnostic } from '../output/index.ts'
import { checkGithubInterrupt } from '../github/index.ts'
import {
  type SkillHost,
  SkillState,
  migrateSkillState,
  skillStateLabel,
} from './state/index.ts'
import { scopeDirectory } from './routes.ts'
import { personalManifest } from './sources.ts'
import {
  leftoverStaging,
  leftoverCopies,
  hostFolders,
  retirementCheck,
} from './retirement/index.ts'
import { duplicateSkillDiagnostics } from './duplicates.ts'
import { skillBases } from './skill-bases.ts'
import { scanSkillJournals } from './journal-diagnostics.ts'
import { selectedReaders } from './readers.ts'
import { selectedSources } from './kept-copy.ts'
import { selectionDiagnostics } from './selection-diagnostics.ts'
import { scanRecordedRoutes } from './recorded-route-diagnostics.ts'
import { type SkillStop, skillStops } from './skill-stops.ts'
import {
  type SkillSyncPlan,
  cachedSkillFiles,
  overlapDiagnostic,
} from './doctor-plan.ts'
import { planDoctorTargets } from './doctor-targets.ts'
import { sourceRemovalCopies } from './source-removals.ts'
import { stateWarnings } from './state-warnings.ts'

export { type SkillSyncPlan } from './doctor-plan.ts'

export async function skillDiagnostics(
  directory: string,
  command: CommandScope,
  selected: SkillHost[],
  home?: string,
  cwd = directory,
  syncPlan: SkillSyncPlan = { kind: 'unprofiled' },
): Promise<{
  diagnostics: Diagnostic[]
  guidanceStop?: string
  stops: SkillStop[]
}> {
  checkGithubInterrupt()

  const { scope, flags } = command

  const root = scopeDirectory(
    directory,
    scope,
    scope === 'user' ? directory : undefined,
  )

  const ledger = new SkillState(root, scope)
  const diagnostics: Diagnostic[] = []

  const label = (file: string) => skillStateLabel(root, scope, file)
  const raw = ledger.read()
  const profile = scope === 'user' ? personalManifest(root).manifest : undefined

  const state = migrateSkillState(
    raw,
    scope === 'user' ? root : undefined,
    profile !== undefined,
  )

  const sources = selectedSources(
    root,
    scope === 'user',
    state.pins,
    state.selections,
  )

  const scannedJournals = scanSkillJournals({
    root,
    command,
    label,
    state,
    readers: selectedReaders({
      root,
      scope,
      state,
      active: scope === 'user' ? selected : undefined,
      profile: profile !== undefined,
    }),
    loading: sources,
  })

  const {
    journals,
    records,
    unreadable,
    pending,
    restoringCopies,
    recoveries,
    stoppedRoutes,
    stoppedCopies,
    blockedRestores,
    syncStops,
  } = scannedJournals

  const { holders, sourceRemovals, reportedCopies, reportedCopyIdentities } =
    sourceRemovalCopies({
      root,
      command,
      state,
      sources,
      recoveries,
      blockedRestores,
      stoppedCopies,
    })

  const checksGuidance = scope === 'project' || profile !== undefined

  const scannedRoutes = scanRecordedRoutes({
    root,
    scope,
    checksGuidance,
    active: scope === 'user' ? selected : undefined,
    state,
    stoppedRoutes,
    label,
  })

  diagnostics.push(...scannedJournals.diagnostics)

  const bases = skillBases(root, scope, selected, home)

  // Both scans read the host skill folders through one reader, so doctor
  // names a folder it cannot read once.
  const folders = hostFolders(root, scope)

  diagnostics.push(
    ...leftoverStaging({
      root,
      scope,
      bases,
      folders,
      journals,
      records,
      unreadable,
      sourceRemovals,
      flags,
      label,
    }),
  )

  diagnostics.push(
    ...stateWarnings({ state, raw, flags, lockLabel: label(ledger.lock) }),
  )

  const skillFiles = cachedSkillFiles(ledger, state)

  const {
    overlap: syncOverlap,
    targetAdvice,
    diagnostics: planDiagnostics,
    guidanceStop,
  } = await planDoctorTargets({
    cwd,
    root,
    command,
    home,
    state,
    selected,
    profile: profile !== undefined,
    ledger,
    label,
    syncPlan,
    syncStops,
    recordStops: scannedJournals.recordStops,
    // Guidance planning reads the journal records before the recorded
    // routes, so a record that stops sync stops it first.
    recordedStop: checksGuidance
      ? (scannedJournals.recordStop ?? scannedRoutes.stopFile)
      : scannedRoutes.stopFile,
  })

  checkGithubInterrupt()
  diagnostics.push(...planDiagnostics)

  const retirement = retirementCheck({
    root,
    ...command,
    state,
    legacyPins: raw.pins,
    active: scope === 'user' ? selected : undefined,
    profile: profile !== undefined,
    overlap: syncOverlap,
    targetAdvice,
    skillFiles,
  })

  const selectedCopies = selectionDiagnostics({
    directory,
    root,
    scope,
    selected,
    profile: profile !== undefined,
    state,
    legacyPins: raw.pins,
    lockLabel: label(ledger.lock),
    sources,
    holders,
    label,
    pending,
    restoringCopies,
    stoppedRoutes,
    stoppedCopies,
    flags,
    skillFiles,
    retirement,
  })

  diagnostics.push(...selectedCopies.diagnostics)

  const extraOverlap =
    syncOverlap !== undefined && !retirement.overlapReported()
      ? overlapDiagnostic(syncOverlap, label)
      : undefined

  if (extraOverlap !== undefined) diagnostics.push(extraOverlap.diagnostic)

  const recordedRoutes = scannedRoutes.report(
    selectedCopies.reportedRoutes,
    targetAdvice,
  )

  diagnostics.push(...recordedRoutes.diagnostics)

  const denied = new Set([
    ...selectedCopies.deniedCopies,
    ...recordedRoutes.failedCopies,
    ...(extraOverlap?.deniedCopies ?? []),
  ])

  const deniedIdentities = new Set([
    ...selectedCopies.deniedIdentities,
    ...recordedRoutes.failedIdentities,
    ...(extraOverlap?.deniedIdentities ?? []),
  ])

  const leftovers = leftoverCopies({
    root,
    scope,
    bases,
    folders,
    state,
    pending,
    reportedCopies,
    flags,
    denied: new Set([...denied, ...selectedCopies.reportedLeftovers]),
    deniedIdentities: new Set([
      ...deniedIdentities,
      ...selectedCopies.reportedLeftoverIdentities,
      ...reportedCopyIdentities,
    ]),
    skillFiles,
    sources,
    label,
    retirement,
  })

  diagnostics.push(...leftovers.diagnostics)

  const duplicateDenied = new Set([...denied, ...leftovers.failedCopies])

  const duplicateDeniedIdentities = new Set([
    ...deniedIdentities,
    ...leftovers.failedIdentities,
  ])

  // The duplicate scan reads host folders too, so doctor names the folders
  // that any scan skipped after it.
  const duplicates = duplicateSkillDiagnostics({
    root,
    scope,
    selected,
    state,
    folders,
    denied: duplicateDenied,
    deniedIdentities: duplicateDeniedIdentities,
    stopped: stoppedCopies,
    retirement,
    skillFiles,
    home,
  })

  const explainedFolders = new Set([
    ...duplicateDenied,
    ...[...selectedCopies.reportedRoutes].flatMap((key) => key.split('\0')),
    ...stoppedRoutes.flatMap(({ requested, destination }) => [
      requested,
      destination,
    ]),
  ])

  diagnostics.push(
    ...folders.unreadable(label, explainedFolders),
    ...duplicates,
  )

  if (syncOverlap === undefined)
    diagnostics.push(...targetAdvice.unreported(label))

  const stops = skillStops({
    journals: scannedJournals.stops,
    routes: recordedRoutes.stops,
    planning: targetAdvice.found,
    selections: Object.keys(state.selections),
    checksGuidance,
    pathsCause: syncPlan.kind === 'stopped' ? syncPlan.pathsCause : undefined,
  })

  return { diagnostics, guidanceStop, stops }
}
