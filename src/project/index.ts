export { type ProjectReport } from './report.ts'
export {
  type ProjectContext,
  createProject,
  label as projectPathLabel,
  scopeFlags,
  scopedStep,
} from './context.ts'
export { initProject } from './init.ts'
export { authoredRuleDirectory } from './authored-rules.ts'
export { importRules } from './import-rules.ts'
export { syncProject } from './sync.ts'
export { syncRuleGuidance } from './sync-rule-guidance.ts'
export { addPack, addPacks } from './add-packs.ts'
export { removePack } from './packs.ts'
export {
  updatePacks,
  previewPackUpdates,
  prepareInteractiveUpdate,
} from './update-packs.ts'
export { listScopes, removeScope } from './scopes/index.ts'
export { addSource } from './sources.ts'
export { pinnedHosts, requirePackManifest } from './manifest-file.ts'
export {
  doctorJson,
  doctorProject,
  type Diagnostic,
  type DiagnosticJson,
} from './doctor/index.ts'
export {
  previewPackUpdateLines,
  packVersionRows,
  packSectionChanges,
  packChangeSummary,
  versionBump,
  type PackUpdate,
} from './pack-update-lines.ts'
export { listPacks, type CatalogPack } from './catalog-packs.ts'
export { requireAtlasState, withWriteLock } from './write-lock.ts'
export { listRules, type GuidanceRules } from './guidance-rules.ts'

export {
  projectCandidates,
  type ProjectCompletion,
  type Candidate,
} from './completion/index.ts'
export { disabledChangesJson, disabledChangeNotes } from './toggles/index.ts'
export { toggleRule } from './toggles/command.ts'
export { ruleCandidates } from './completion/index.ts'
export { prepareInteractiveRules, type RuleChoice } from './toggles/index.ts'
export { validateCatalog } from './validate-catalog.ts'
export { listSources, updateSource, removeSource } from './manage-sources.ts'

export { manifestLocation, readManifest } from './manifest-file.ts'
export { readLock } from './lockfile.ts'
export { resolveRulePacks } from './guidance-rules.ts'
export { projectPathChain } from './scopes/index.ts'
export { targets, targetHosts, claudeInstructionPaths } from './host-targets.ts'
export {
  codexGuidanceChain,
  guidanceBudget,
  totalGuidanceBytes,
  type GuidanceFileSize,
  hostBudgetMessage,
  hostBudgetSteps,
} from './budgets/index.ts'
export { guidanceReader, type GuidanceReader } from './guidance-read.ts'
export {
  inheritedGuidance,
  type InheritedGuidance,
} from './inherited-guidance.ts'
export { editMcp, mcpAddHosts } from './mcp.ts'
export { listMcp } from './mcp-list.ts'
