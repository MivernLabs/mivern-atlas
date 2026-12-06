export { type RetirementCheck, retirementCheck } from './check.ts'
export { type SyncTargetMatch, type TargetCheckResult } from './targets.ts'
export { hasDeniedIdentity, tryIdentity } from './folder-match.ts'
export { leftoverCopies } from './leftovers.ts'
export { leftoverStaging } from './leftover-staging.ts'
export { folderCaseKey } from './staging-keys.ts'
export {
  type HostFolders,
  hostFolders,
  isUnsearchableFolder,
} from './host-folders.ts'
export { planRetirements, planRetiredPublications } from './plan.ts'
export { type ObsoleteCopy, copyPin, planRetirement } from './retire.ts'
export { changedRouteOutcome } from './changed-route.ts'
export {
  didNotSyncMessage,
  syncTargetFailure,
  targetDiagnosticMessage,
  targetErrorFile,
} from './target-errors.ts'

export { obsoleteMessage, removeObsolete } from './remove-obsolete.ts'
export { retiredEntryDoctorMessage } from './retired-entry.ts'
export { obsoleteRouteAvailable, statRetiringCopy } from './route.ts'
