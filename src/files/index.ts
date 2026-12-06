export {
  type PathValue,
  isUnresolvable,
  isAccessDenied,
  inside,
  physicalPath,
  pathLinkStatus,
  tryPhysicalPath,
  pathValue,
  tryPathValue,
  contains,
  anchorRoute,
  sharedPrefix,
  leavesAnchor,
  anchorBase,
  anchorPath,
  samePlace,
  displayPath,
  portablePath,
  localRequest,
} from './paths.ts'
export {
  lineBreakReason,
  unprintablePathReason,
  shellWord,
  powerShellString,
  powerShellWord,
  commandWord,
} from './shell-word.ts'
export { fileIdentity } from './file-identity.ts'
export { folderCase } from './case-probe.ts'
export { type DiskCase, diskCase, casePathKey } from './disk-case.ts'
export { WindowsFileIdError } from './windows-file-id.ts'
export {
  type WindowsVolumeCalls,
  WindowsPathError,
  windowsVolumeCalls,
  mountedVolume,
  mountRoot,
  mountPointTarget,
  volumeGuidTarget,
  driveRoot,
  driveExists,
} from './windows-volume.ts'
export { windowsSpelling } from './windows-spelling.ts'
export {
  stat,
  countLineFeeds,
  readBytes,
  readOptional,
  NotRegularFile,
  UnsafeDestination,
  writePath,
  replaceFile,
  createFile,
} from './writes.ts'
export {
  checkStateReadAccess,
  decodeStateText,
  readStateBytes,
  readStateDirectory,
  readStateText,
} from './state-file.ts'
export { statForRead, readLookupMessage, type ReadKind } from './read-access.ts'
export { type StagedChange, type StagedFile, stageFile } from './staged-file.ts'
export {
  atlasDirectory,
  validateAtlasState,
  planStateIgnore,
  mcpInstallsFile,
  proposalsFolder,
  DestinationOverlap,
  DestinationPlan,
  hostWritePath,
} from './destinations.ts'
export {
  atomicNoReplaceAvailable,
  exchangeDirectories,
  renameDirectoryNoReplace,
  DestinationExists,
} from './directory-exchange.ts'
export { retryRename, type RenameOptions } from './rename-retry.ts'
export { machineIdentity } from './machine.ts'
export {
  type HeldLock,
  takeLock,
  lockCleanupChanges,
  staleLock,
  staleLockMessage,
} from './write-lock.ts'
export { lineEnding, toLf, serializedText } from './line-endings.ts'
export { skillStateFiles, skillJournalFolders } from './skill-state-paths.ts'
export { heldLockError } from './held-lock-error.ts'
export { checkWriteLockParent, keptLeftovers } from './lock-folders.ts'
export {
  type FileChange,
  fileChange,
  plannedWrite,
  combineFileChanges,
} from './file-change.ts'
