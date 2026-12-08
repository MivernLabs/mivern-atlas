import { type HostId, type Scope } from '../hosts/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { type JsonFormat } from './json-file.ts'
import { type JsonTableSelection } from './json-tables.ts'

export type HostEntries = Readonly<Record<string, unknown>>

export type HostConfigSnapshot = {
  readonly entries: HostEntries
  readonly text?: string | undefined
  readonly ambiguous?: ((name: string) => string | undefined) | undefined
  readonly table?: ((name: string) => readonly string[]) | undefined
  // Host settings that take the place of an entry Atlas manages.
  readonly warnings?: ((name: string) => readonly McpWarning[]) | undefined
}

// A setting the host reads in place of a managed entry. It never fails the
// run. The report renders `file` the way it shows result files and passes
// that form to `message`.
export type McpWarning = {
  readonly file: string
  readonly message: (file: string) => string
  // Show `file` exactly as the user wrote it, as a path from an environment
  // variable that the host reads without normalizing.
  readonly asGiven?: true | undefined
}

export type DriverContext = {
  readonly scope: Scope
  readonly root: string
  readonly home: string
  readonly homeOverride: string | undefined
}

export type UnsupportedSelection = {
  readonly reason: string
  readonly shortReason?: string | undefined
}

export type ConfigWriter = {
  readonly method: 'atlas' | HostId
  readonly format: JsonFormat | 'toml' | 'yaml'
  readonly tables: JsonTableSelection
}

export type DriverTarget = {
  readonly kind: 'supported'
  readonly file: string
  readonly unavailable?: string | undefined
  readonly writer: ConfigWriter
  unsupportedSelection?(
    name: string,
    selection: McpServerSelection,
  ): UnsupportedSelection | undefined
  expectedEntry(selection: McpServerSelection): HostEntries
  normalizeEntry?(entry: HostEntries): HostEntries
  read(): HostEntries
  readSnapshot?(): HostConfigSnapshot
  workspaceTrust?(
    intent: 'add' | 'sync' | 'remove',
  ):
    | { readonly kind: 'untrusted' | 'unknown'; readonly reason: string }
    | undefined
  writeRefusal?(
    name: string,
    entries: HostEntries,
    selection?: McpServerSelection,
    text?: string,
    table?: readonly string[],
  ): string | undefined
  add(
    name: string,
    selection: McpServerSelection,
    options: { readonly signal: AbortSignal },
  ): Promise<void>
  readonly replace?:
    | 'add'
    | ((
        name: string,
        selection: McpServerSelection,
        options: {
          readonly signal: AbortSignal
          readonly installedSha256: string
        },
      ) => void | Promise<void>)
  remove(
    name: string,
    signal: AbortSignal,
    installedSha256: string,
  ): Promise<void>
}

export type UnsupportedTarget = UnsupportedSelection & {
  readonly kind: 'unsupported'
  readonly sharedFile?: string
}

export type FailedTarget = {
  readonly kind: 'failed'
  readonly file: string
  readonly reason: string
}

export class HostCommandError extends Error {}

export class UntrustedWorkspaceError extends HostCommandError {}

export function readTargetConfig(target: DriverTarget): HostConfigSnapshot {
  return target.readSnapshot?.() ?? { entries: target.read() }
}

export function entryChangedDuringSync(): Error {
  return new Error('The entry changed during sync. Rerun Atlas to inspect it.')
}

export type McpDriver = {
  readonly host: HostId
  target(
    context: DriverContext,
  ): DriverTarget | UnsupportedTarget | FailedTarget
}
