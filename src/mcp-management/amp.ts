import { join } from 'node:path'
import { record } from '../json/index.ts'
import { type McpDriver } from './driver.ts'
import { selectConfigFile } from './host-config.ts'
import { jsonFileTarget } from './json-file-driver.ts'

export const ampDriver: McpDriver = {
  host: 'amp',
  target(context) {
    const user = context.scope === 'user'
    const base = user ? context.home : context.root
    const directory = user ? join(base, '.config', 'amp') : join(base, '.amp')
    const fallback = join(directory, 'settings.json')

    const file = selectConfigFile({
      base,
      user,
      fallback,
      candidates: [fallback, join(directory, 'settings.jsonc')],
      host: 'Amp',
    })

    if (typeof file !== 'string') return file

    // The CLI's remove command can fall back to a different scope.
    return {
      ...jsonFileTarget({
        base,
        user,
        file,
        tables: [{ keys: ['amp.mcpServers'] }],
        format: 'jsonc',
        expectedEntry({ command, args = [] }) {
          return { command, args }
        },
      }),
      unsupportedSelection(_name, { env = [] }) {
        if (env.length > 0)
          return {
            reason:
              'Atlas manages Amp MCP servers only without environment references. Amp does not document whether it expands stdio env references at startup without saving their values.',
            shortReason:
              'Amp needs a selection without environment references.',
          }
      },
      normalizeEntry({ args, env, ...entry }) {
        const emptyEnv = record(env) && Object.keys(env).length === 0

        return {
          ...entry,
          args: args ?? [],
          ...(env !== undefined && !emptyEnv && { env }),
        }
      },
    }
  },
}
