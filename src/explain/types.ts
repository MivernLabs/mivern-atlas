import { type HostId, type Scope } from '../hosts/index.ts'
import { type InheritedGuidance } from '../project/index.ts'
import { type InstalledSkill } from '../skills/index.ts'

export type ExplainOptions = {
  readonly cwd: string
  readonly scope?: Scope | undefined
  readonly path?: string | undefined
  readonly home?: string | undefined
  readonly hosts?: 'all' | readonly HostId[] | undefined
  readonly projectRoot?: string | undefined
}

export type ExplainedDiagnostic = {
  readonly path: string
  readonly message: string
}

export type ExplainedFile = {
  readonly path: string
  readonly bytes: number
  readonly group: number | null
  readonly discovery: 'automatic' | 'configuration' | 'manual'
}

export type ExplainedBudget = {
  readonly limit: number
  readonly bytes: number
  readonly over: boolean
  readonly files: readonly string[]
}

export type ExplainedHost = {
  readonly id: HostId
  readonly files: readonly ExplainedFile[]
  readonly inheritedGuidance: InheritedGuidance | null
  readonly budgets: readonly ExplainedBudget[]
  readonly skills: readonly InstalledSkill[]
  readonly diagnostics: readonly ExplainedDiagnostic[]
}

export type ExplainedSource =
  | { readonly kind: 'bundled' }
  | { readonly kind: 'local'; readonly alias: string; readonly path: string }
  | {
      readonly kind: 'github'
      readonly alias: string
      readonly repository: string
      readonly path: string
      readonly commit: string
    }

export type ExplainedSection = {
  readonly heading: string
  readonly occurrence?: number
  readonly enabled: boolean
}

export type ExplainedPack = {
  readonly name: string
  readonly version: string
  readonly source: ExplainedSource
  readonly sections: readonly ExplainedSection[]
}

export type ExplainedGroup = {
  readonly folder: string | null
  readonly rules: readonly string[]
  readonly packs: readonly ExplainedPack[]
}

export type ExplainResult = {
  readonly schema: 1
  readonly scope: Scope
  readonly root: string
  readonly path: string
  readonly folder: string | null
  readonly groups: readonly ExplainedGroup[]
  readonly hosts: readonly ExplainedHost[]
}
