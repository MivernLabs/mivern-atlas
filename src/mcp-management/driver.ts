import { type HostId, type Scope } from '../hosts/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'

export type DriverContext = {
  readonly scope: Scope
  readonly root: string
  readonly home: string
  readonly homeOverride: string | undefined
}

export type DriverTarget = {
  readonly kind: 'supported'
  readonly file: string
  readonly unavailable?: string
  expectedEntry(selection: McpServerSelection): unknown
  read(): Readonly<Record<string, unknown>>
  add(
    name: string,
    selection: McpServerSelection,
    signal: AbortSignal,
  ): Promise<void>
  remove(name: string, signal: AbortSignal): Promise<void>
}

export type UnsupportedTarget = {
  readonly kind: 'unsupported'
  readonly reason: string
  readonly sharedFile?: string
}

export type FailedTarget = {
  readonly kind: 'failed'
  readonly file: string
  readonly reason: string
}

export class HostCommandError extends Error {}

export type McpDriver = {
  readonly host: HostId
  target(
    context: DriverContext,
  ): DriverTarget | UnsupportedTarget | FailedTarget
}
