export { personalRules, projectRules, scopeRules } from './rules.ts'
export {
  sha256,
  assertLegacyGuidance,
  geminiImport,
  type GuidanceTarget,
  GuidanceEditError,
  planGuidance,
  guidancePlan,
  type SectionInsertion,
  sectionInsertion,
  removeScopedSection,
} from './sections.ts'
export { scopeClaudeBridge, hasLegacyLink, hasClaudeImport } from './claude.ts'
export {
  renderGuidance,
  renderGuidanceContent,
  type RenderedPack,
  type RenderedSection,
} from './render.ts'
export {
  type KeyedSection,
  type UnresolvedSection,
  keyedSections,
  resolveDisabledSections,
} from './disabled-sections.ts'
export { codexConfig } from './codex.ts'
export { type PackSection, packSections, sectionKey } from './pack-sections.ts'
