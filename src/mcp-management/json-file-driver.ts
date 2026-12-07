import { join } from 'node:path'
import { inside, pathValue, portablePath, writePath } from '../files/index.ts'
import { type HostId } from '../hosts/index.ts'
import { record } from '../json/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { type HostEntries, type McpDriver } from './driver.ts'
import { configDirectory } from './host-config.ts'
import {
  addJsonMcpEntry,
  removeJsonMcpEntry,
  replaceJsonMcpEntry,
} from './json-config.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
  type JsonAmbiguity,
  repeatedMcpServersMessage,
} from './json-duplicates.ts'
import { assertStandaloneFile, readJsonFileWithText } from './json-file.ts'
import { commentedReplaceMemberRefusal } from './json-members.ts'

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

const emptyAmbiguity: JsonAmbiguity = {
  repeatedMcpServers: false,
  duplicateServers: new Set(),
  duplicateMembers: new Map(),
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

      let lastText: string | undefined
      let lastAmbiguity: JsonAmbiguity = emptyAmbiguity

      return {
        kind: 'supported',
        file,
        unsupportedSelection(_name: string, selection: McpServerSelection) {
          if (selection.env?.length) return envRefusal
        },
        expectedEntry,
        read() {
          writePath(base, file, user)
          assertStandaloneFile(file)
          lastText = undefined
          lastAmbiguity = emptyAmbiguity

          const loaded = readJsonFileWithText(file, 'JSON with comments')

          if (loaded === undefined) return {}

          const { text, parsed } = loaded

          if (!record(parsed))
            throw new Error(
              `Expected an object with an optional mcpServers object in ${portablePath(file)}.`,
            )

          const ambiguity = inspectJsonAmbiguity(text)

          if (ambiguity.repeatedMcpServers)
            throw new Error(repeatedMcpServersMessage(file))

          if (!Object.hasOwn(parsed, 'mcpServers')) {
            lastText = text
            lastAmbiguity = ambiguity

            return {}
          }

          if (!record(parsed.mcpServers))
            throw new Error(
              `Expected an object with an optional mcpServers object in ${portablePath(file)}.`,
            )

          lastText = text
          lastAmbiguity = ambiguity

          return parsed.mcpServers
        },
        ambiguousEntry(name) {
          return entryAmbiguityMessage(lastAmbiguity, file, name)
        },
        writeRefusal(name, entries, selection) {
          if (selection === undefined || !Object.hasOwn(entries, name)) return

          return commentedReplaceMemberRefusal(
            lastText,
            file,
            name,
            entries[name],
            expectedEntry(selection),
          )
        },
        add(name, selection, { signal }) {
          addJsonMcpEntry({
            base,
            user,
            file,
            name,
            value: expectedEntry(selection),
            signal,
          })

          return Promise.resolve()
        },
        replace(name, selection, { signal, installedSha256 }) {
          replaceJsonMcpEntry({
            base,
            user,
            file,
            name,
            value: expectedEntry(selection),
            installedSha256,
            signal,
          })
        },
        remove(name, signal, installedSha256) {
          removeJsonMcpEntry({
            base,
            user,
            file,
            name,
            installedSha256,
            signal,
          })

          return Promise.resolve()
        },
      }
    },
  }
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
