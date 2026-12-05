export { hosts, type HostId, type RegisteredHost } from './registry.ts'
export {
  type Scope,
  allHosts,
  isHostId,
  userHome,
  ignoredHostHomes,
  codexHome,
  copilotHome,
  skillDirs,
  coverSkillDirs,
  activeCodexInstructions,
  codexInstructionPaths,
  userInstruction,
  legacyCodexSkillDirs,
} from './targets.ts'
export { detectHosts, listHosts } from './detect.ts'
export { guidanceLimits } from './guidance-limits.ts'
