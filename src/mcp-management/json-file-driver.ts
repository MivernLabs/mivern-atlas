import { join } from 'node:path'
import { inside, pathValue, portablePath, writePath } from '../files/index.ts'
import { type HostId } from '../hosts/index.ts'
import { record } from '../json/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import {
  type DriverTarget,
  type HostConfigSnapshot,
  type HostEntries,
  type McpDriver,
} from './driver.ts'
import { configDirectory, otherEntryRefusal } from './host-config.ts'
import {
  addJsonMcpEntry,
  removeJsonMcpEntry,
  replaceJsonMcpEntry,
} from './json-config.ts'
import { firstDuplicateJsonPath } from './json-duplicates.ts'
import {
  type JsonFormat,
  assertStandaloneFile,
  readJsonFileWithText,
} from './json-file.ts'
import { commentedReplaceMemberRefusal } from './json-members.ts'
import {
  mcpServersTables,
  readJsonTables,
  type JsonTableSelection,
} from './json-tables.ts'

type EnvRefusal = {
  readonly reason: string
  readonly shortReason: string
}

type JsonFileDriverSpec = {
  readonly host: HostId
  readonly projectDir: readonly string[]
  readonly userDir: readonly string[]
  readonly fileName: string
  readonly type?: 'stdio'
  readonly envRefusal: EnvRefusal
}

function jsonFileDriver({
  host,
  projectDir,
  userDir,
  fileName,
  type,
  envRefusal,
}: JsonFileDriverSpec): McpDriver {
  function expectedEntry({
    command,
    args = [],
  }: McpServerSelection): HostEntries {
    return {
      ...(type !== undefined && { type }),
      command,
      ...(args.length > 0 && { args }),
    }
  }

  return {
    host,
    target(context) {
      const { scope, root, home } = context
      const user = scope === 'user'
      const base = user ? home : root
      const requestedDir = join(base, ...(user ? userDir : projectDir))
      const requestedFile = join(requestedDir, fileName)

      const directory = user
        ? configDirectory(context, requestedDir)
        : requestedDir

      if (typeof directory !== 'string') return directory

      const file = join(directory, fileName)

      if (user && !inside(pathValue(home).resolved, directory)) {
        return {
          kind: 'failed',
          file: requestedFile,
          reason: `Refusing to write ${portablePath(requestedFile)} -> ${portablePath(file)} outside the home. Move the destination inside the home or replace the link.`,
        }
      }

      return {
        ...jsonFileTarget({ base, user, file, expectedEntry }),
        unsupportedSelection(_name, selection) {
          if (selection.env?.length) return envRefusal
        },
      }
    },
  }
}

type JsonConfig = {
  readonly base: string
  readonly file: string
  readonly user: boolean
  readonly format?: JsonFormat
  readonly tables?: JsonTableSelection | undefined
  // Host settings in the same file that take the place of a managed entry.
  readonly warnings?:
    ((doc: HostEntries) => HostConfigSnapshot['warnings']) | undefined
}

export function readMcpJson({
  base,
  file,
  user,
  format,
  tables,
  warnings,
}: JsonConfig): HostConfigSnapshot {
  const path = writePath(base, file, user)
  assertStandaloneFile(path, file)
  const loaded = readJsonFileWithText(path, format)

  // A missing file can still have overrides elsewhere, as Devin's local file.
  if (loaded === undefined) return { entries: {}, warnings: warnings?.({}) }

  const { parsed, text } = loaded

  if (!record(parsed))
    throw new Error(`Expected an object in ${portablePath(file)}.`)

  return {
    ...readJsonTables(parsed, text, file, tables),
    text,
    warnings: warnings?.(parsed),
  }
}

export function jsonFileTarget({
  expectedEntry,
  format = 'json-comments-no-trailing-commas',
  tables = mcpServersTables,
  warnings,
  ...location
}: JsonConfig & {
  readonly expectedEntry: DriverTarget['expectedEntry']
}): DriverTarget {
  const { file } = location

  const config = { ...location, format, tables }
  const readSnapshot = () => readMcpJson({ ...config, warnings })

  return {
    kind: 'supported',
    file,
    writer: { method: 'atlas', format, tables },
    expectedEntry,
    read() {
      return readSnapshot().entries
    },
    readSnapshot,
    writeRefusal(name, entries, selection, text, table) {
      if (selection === undefined || !Object.hasOwn(entries, name)) return

      return commentedReplaceMemberRefusal(
        text,
        file,
        name,
        entries[name],
        expectedEntry(selection),
        table,
      )
    },
    add(name, selection, { signal }) {
      addJsonMcpEntry({
        ...config,
        name,
        value: expectedEntry(selection),
        signal,
      })

      return Promise.resolve()
    },
    replace(name, selection, { signal, installedSha256 }) {
      replaceJsonMcpEntry({
        ...config,
        name,
        value: expectedEntry(selection),
        signal,
        installedSha256,
      })
    },
    remove(name, signal, installedSha256) {
      removeJsonMcpEntry({ ...config, name, signal, installedSha256 })

      return Promise.resolve()
    },
  }
}

export function jsonRewriteRefusal({
  entries,
  name,
  host,
  text,
}: {
  readonly entries: HostEntries
  readonly name: string
  readonly host: string
  readonly text?: string | undefined
}): string | undefined {
  const duplicate =
    text === undefined ? undefined : firstDuplicateJsonPath(text)

  if (duplicate !== undefined)
    return `${host} could collapse duplicate key "${duplicate}". Remove the duplicate key before rerunning Atlas.`

  return otherEntryRefusal({
    entries,
    name,
    host,
    unsafeFields() {
      return []
    },
  })
}

export const cursorDriver = jsonFileDriver({
  host: 'cursor',
  projectDir: ['.cursor'],
  userDir: ['.cursor'],
  fileName: 'mcp.json',
  type: 'stdio',
  envRefusal: {
    reason:
      'Atlas manages Cursor MCP servers only without environment references. Cursor documents ${env:VAR} but not whether it ever saves expanded values to mcp.json.',
    shortReason: 'Cursor needs a selection without environment references.',
  },
})

export const kiroDriver = jsonFileDriver({
  host: 'kiro',
  projectDir: ['.kiro', 'settings'],
  userDir: ['.kiro', 'settings'],
  fileName: 'mcp.json',
  envRefusal: {
    reason:
      'Atlas manages Kiro MCP servers only without environment references. Kiro expands only variables approved in its settings and does not document whether it saves expanded values.',
    shortReason: 'Kiro needs a selection without environment references.',
  },
})

export const junieDriver = jsonFileDriver({
  host: 'junie',
  projectDir: ['.junie', 'mcp'],
  userDir: ['.junie', 'mcp'],
  fileName: 'mcp.json',
  envRefusal: {
    reason:
      'Atlas manages Junie MCP servers only without environment references. Junie does not document environment variable expansion in mcp.json.',
    shortReason: 'Junie needs a selection without environment references.',
  },
})

export const antigravityDriver = jsonFileDriver({
  host: 'antigravity',
  projectDir: ['.agents'],
  userDir: ['.gemini', 'config'],
  fileName: 'mcp_config.json',
  envRefusal: {
    reason:
      'Atlas manages Antigravity MCP servers only without environment references. Antigravity does not document environment variable expansion in project or user MCP config files.',
    shortReason:
      'Antigravity needs a selection without environment references.',
  },
})
