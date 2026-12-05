import { type HostId, type Scope } from '../hosts/index.ts'
import { type InstalledSkill } from '../skills/index.ts'

export type ExplainOptions = {
  readonly cwd: string
  readonly scope?: Scope
  readonly path?: string
  readonly home?: string
  readonly hosts?: 'all' | readonly HostId[]
}

export type ExplainedFile = {
  path: string
  bytes: number
  group: number | null
  discovery: 'automatic' | 'configuration' | 'manual'
}

export type ExplainedHost = {
  id: HostId
  files: ExplainedFile[]
  budgets: {
    limit: number
    bytes: number
    over: boolean
    files: string[]
  }[]
  skills: InstalledSkill[]
}

export type ExplainedPack = {
  name: string
  version: string
  source:
    | { kind: 'bundled' }
    | { kind: 'local'; alias: string; path: string }
    | {
        kind: 'github'
        alias: string
        repository: string
        path: string
        commit: string
      }
  sections: { heading: string; occurrence?: number; enabled: boolean }[]
}

export type ExplainResult = {
  schema: 1
  scope: Scope
  root: string
  path: string
  folder: string | null
  groups: {
    folder: string | null
    rules: string[]
    packs: ExplainedPack[]
  }[]
  hosts: ExplainedHost[]
}
