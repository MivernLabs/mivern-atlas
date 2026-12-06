import { createHash } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import {
  machineIdentity,
  mcpInstallsFile,
  portablePath,
  replaceFile,
  writePath,
} from '../files/index.ts'
import { isHostId, type HostId, type Scope } from '../hosts/index.ts'
import { isMcpName, type McpServerSelection } from '../manifest/index.ts'
import { record } from '../json/index.ts'
import { readJsonFile } from './json-file.ts'

export type Install = {
  readonly host: HostId
  readonly scope: Scope
  readonly file: string
  readonly name: string
  readonly sha256: string
  readonly selectionSha256: string
  readonly defaultHost?: true
}

type Entry = Pick<Install, 'file' | 'name'>

export function entryKey({ file, name }: Entry): string {
  return JSON.stringify([file, name])
}

export function entryHash(entry: unknown): string {
  const canonical = JSON.stringify(entry, (_key, value: unknown) =>
    record(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  )

  return createHash('sha256').update(canonical).digest('hex')
}

export function selectionHash({
  command,
  args = [],
  env = [],
}: McpServerSelection): string {
  return entryHash({ command, args, env: [...new Set(env)].sort() })
}

function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isInstall(value: unknown, scope: Scope): value is Install {
  return (
    record(value) &&
    isHostId(value.host) &&
    value.scope === scope &&
    typeof value.file === 'string' &&
    isAbsolute(value.file) &&
    !value.file.includes('\0') &&
    typeof value.name === 'string' &&
    isMcpName(value.name) &&
    isHash(value.sha256) &&
    isHash(value.selectionSha256) &&
    (value.defaultHost === undefined || value.defaultHost === true)
  )
}

type InstallState = {
  readonly file: string
  readonly machine: string | undefined
  readonly entries: ReadonlyMap<string, Install>
  save(install: Install | undefined, entry: Entry): void
}

export function readInstalls(
  root: string,
  scope: Scope,
  selected: boolean,
): InstallState {
  const file = join(root, '.atlas', mcpInstallsFile)
  const raw = readJsonFile(file)
  const machine = selected || raw !== undefined ? machineIdentity() : undefined
  const entries = new Map<string, Install>()

  const invalid = () =>
    new Error(
      `Invalid MCP install record at ${portablePath(file)}. Repair the record before running Atlas.`,
    )

  if (raw !== undefined) {
    if (
      !record(raw) ||
      raw.schema !== 1 ||
      !isHash(raw.machine) ||
      !Array.isArray(raw.installs)
    )
      throw invalid()

    if (raw.machine === machine) {
      for (const install of raw.installs) {
        if (!isInstall(install, scope)) throw invalid()

        const key = entryKey(install)

        if (entries.has(key)) throw invalid()

        entries.set(key, install)
      }
    }
  }

  return {
    file,
    machine,
    entries,
    save(install, entry) {
      const key = entryKey(entry)

      if (!install && !entries.has(key)) return
      if (machine === undefined)
        throw new Error(
          'Atlas could not read the machine identity for the MCP install record.',
        )

      const next = new Map(entries)

      if (install) next.set(key, install)
      else next.delete(key)

      const text = JSON.stringify(
        { schema: 1, machine, installs: [...next.values()] },
        null,
        2,
      )

      const path = writePath(root, file, scope === 'user')
      replaceFile(path, text + '\n')

      if (install) entries.set(key, install)
      else entries.delete(key)
    },
  }
}
