import { isAbsolute, join } from 'node:path'
import { inside, tryPhysicalPath } from '../files/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import {
  type DriverContext,
  type HostEntries,
  type McpDriver,
} from './driver.ts'
import {
  configDirectory,
  platformConfigHome,
  readHostEntries,
} from './host-config.ts'
import { gooseSources, sourceWarnings } from './goose-sources.ts'
import { writeYamlEntry } from './yaml/index.ts'

const projectScope = {
  reason:
    'Goose reads extensions only from its user config.yaml. Rerun with --scope user to manage Goose.',
  shortReason: 'Goose needs user scope.',
}

// Goose 1.61 looks up each env_keys name in upper case, so a name with
// lower-case letters would never match the variable the selection names.
const lowercaseEnv = {
  reason:
    'Goose reads environment variables by their upper-case names. Atlas refuses Goose selections whose environment names contain lower-case letters.',
  shortReason: 'Goose needs upper-case environment names.',
}

// `goose configure` finds an extension by its lower-cased name, so it could
// not toggle or remove a name with upper-case letters.
const uppercaseName = {
  reason:
    'Goose looks up extensions by their lower-case names. Rename the server with lower-case letters to manage it in Goose.',
  shortReason: 'Goose needs a lower-case server name.',
}

// Envs::DISALLOWED_KEYS in crates/oi-kit-agent/src/extension.rs at Goose
// v1.61.0. Goose drops these names from a server's environment, matching
// them without regard to case.
const blockedEnvNames = new Set(
  [
    'PATH',
    'PATHEXT',
    'SystemRoot',
    'windir',
    'LD_LIBRARY_PATH',
    'LD_PRELOAD',
    'LD_AUDIT',
    'LD_DEBUG',
    'LD_BIND_NOW',
    'LD_ASSUME_KERNEL',
    'DYLD_LIBRARY_PATH',
    'DYLD_INSERT_LIBRARIES',
    'DYLD_FRAMEWORK_PATH',
    'PYTHONPATH',
    'PYTHONHOME',
    'NODE_OPTIONS',
    'RUBYOPT',
    'GEM_PATH',
    'GEM_HOME',
    'CLASSPATH',
    'GO111MODULE',
    'GOROOT',
    'APPINIT_DLLS',
    'SESSIONNAME',
    'ComSpec',
    'TEMP',
    'TMP',
    'LOCALAPPDATA',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
  ].map((name) => name.toUpperCase()),
)

function blockedEnv(names: readonly string[]) {
  const blocked = names.filter((name) =>
    blockedEnvNames.has(name.toUpperCase()),
  )

  if (blocked.length === 0) return

  return {
    reason: `Goose drops ${blocked.join(', ')} from an extension's environment. Remove ${blocked.length === 1 ? 'that name' : 'those names'} from --env to manage the server in Goose.`,
    shortReason: 'Goose blocks an environment name.',
  }
}

// Goose resolves env_keys from the environment or its secret store when it
// starts the server and never writes the values to config.yaml.
function expectedEntry({
  command,
  args = [],
  env = [],
}: McpServerSelection): HostEntries {
  return {
    enabled: true,
    type: 'stdio',
    cmd: command,
    args,
    ...(env.length > 0 && { env_keys: [...new Set(env)] }),
  }
}

// GOOSE_PATH_ROOT moves every Goose folder under one absolute root. Otherwise
// Goose follows XDG_CONFIG_HOME on macOS and Linux and uses
// %APPDATA%\Block\goose\config on Windows.
function configFolder(context: DriverContext): {
  readonly path: string
  readonly setting?: string | undefined
} {
  const root = process.env.GOOSE_PATH_ROOT

  if (context.homeOverride === undefined && root && isAbsolute(root))
    return { path: join(root, 'config'), setting: 'GOOSE_PATH_ROOT' }

  const base = platformConfigHome(context, { xdgOnMac: true })

  const path =
    process.platform === 'win32'
      ? join(base.path, 'Block', 'goose', 'config')
      : join(base.path, 'goose')

  return { path, setting: base.variable }
}

export const gooseDriver: McpDriver = {
  host: 'goose',
  target(context) {
    const { scope, home } = context

    if (scope === 'project') return { kind: 'unsupported', ...projectScope }

    const folder = configFolder(context)
    const config = configDirectory(context, folder.path, folder.setting)

    if (typeof config !== 'string') return config

    const file = join(config, 'config.yaml')

    // Same write boundary as Zed: the home, or the config folder outside it.
    const writeRoot = inside(tryPhysicalPath(home) ?? home, config)
      ? home
      : config

    const write = (
      name: string,
      value: HostEntries | undefined,
      installedSha256: string | undefined,
      signal: AbortSignal,
    ) =>
      writeYamlEntry({
        root: writeRoot,
        user: true,
        file,
        change: { key: 'extensions', name, value },
        installedSha256,
        signal,
      })

    return {
      kind: 'supported',
      file,
      writer: {
        method: 'atlas',
        format: 'yaml',
        tables: [{ keys: ['extensions'] }],
      },
      unsupportedSelection(name, { env = [] }) {
        if (name !== name.toLowerCase()) return uppercaseName
        if (env.some((key) => key !== key.toUpperCase())) return lowercaseEnv

        return blockedEnv(env)
      },
      expectedEntry,
      read() {
        return readHostEntries(file, 'extensions', 'yaml')
      },
      readSnapshot() {
        return {
          entries: readHostEntries(file, 'extensions', 'yaml'),
          warnings: sourceWarnings({
            sources: gooseSources(context),
            userFile: file,
            replaced:
              context.homeOverride === undefined &&
              process.env.EXTENSIONS !== undefined,
          }),
        }
      },
      async add(name, selection, { signal }) {
        write(name, expectedEntry(selection), undefined, signal)
      },
      replace(name, selection, { signal, installedSha256 }) {
        write(name, expectedEntry(selection), installedSha256, signal)
      },
      async remove(name, signal, installedSha256) {
        write(name, undefined, installedSha256, signal)
      },
    }
  },
}
