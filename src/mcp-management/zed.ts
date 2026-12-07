import { join } from 'node:path'
import { inside, tryPhysicalPath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { type HostEntries, type McpDriver } from './driver.ts'
import { configDirectory, platformConfigHome } from './host-config.ts'
import { jsonFileTarget } from './json-file-driver.ts'

// Zed 1.30 passes env values to the server as written.
const envRefusal = {
  reason:
    'Zed passes environment values to the server as written and does not expand references. Atlas refuses Zed selections with environment references.',
  shortReason: 'Zed needs a selection without environment references.',
}

// Zed merges these settings over the root context_servers.
const overrideKeys = [
  'macos',
  'linux',
  'windows',
  'dev',
  'nightly',
  'preview',
  'stable',
]

function expectedEntry({
  command,
  args = [],
}: McpServerSelection): HostEntries {
  return { command, args }
}

function overridePath(
  settings: Readonly<Record<string, unknown>>,
  name: string,
): string | undefined {
  const holds = (value: unknown) =>
    record(value) &&
    record(value.context_servers) &&
    Object.hasOwn(value.context_servers, name)

  for (const key of overrideKeys) {
    if (holds(settings[key])) return `${key}.context_servers.${name}`
  }

  if (!record(settings.profiles)) return

  for (const [profile, value] of Object.entries(settings.profiles)) {
    if (record(value) && holds(value.settings))
      return `profiles.${profile}.settings.context_servers.${name}`
  }
}

export const zedDriver: McpDriver = {
  host: 'zed',
  target(context) {
    const { scope, root, home } = context
    const user = scope === 'user'

    let config = join(root, '.zed')

    if (user) {
      const base = platformConfigHome(context, { xdgOnMac: false })

      const name = process.platform === 'win32' ? 'Zed' : 'zed'

      const resolved = configDirectory(
        context,
        join(base.path, name),
        base.variable,
      )

      if (typeof resolved !== 'string') return resolved

      config = resolved
    }

    const file = join(config, 'settings.json')

    // XDG_CONFIG_HOME or APPDATA can point outside the home. Then the config
    // folder is the write boundary.
    const writeBase = !user
      ? root
      : inside(tryPhysicalPath(home) ?? home, config)
        ? home
        : config

    const target = jsonFileTarget({
      base: writeBase,
      user,
      file,
      format: 'jsonc',
      tables: [{ keys: ['context_servers'] }],
      expectedEntry,
      warnings: (settings) => (name) => {
        const path = overridePath(settings, name)

        if (path === undefined) return []

        return [
          {
            file,
            message: (shown) =>
              `Zed reads ${path} in ${shown} instead of the entry Atlas manages.`,
          },
        ]
      },
    })

    return {
      ...target,
      unsupportedSelection(_name, selection) {
        if (selection.env?.length) return envRefusal
      },
    }
  },
}
