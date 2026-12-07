import { join } from 'node:path'
import { record } from '../json/index.ts'
import { type McpDriver } from './driver.ts'
import { references } from './host-command.ts'
import { selectConfigFile } from './host-config.ts'
import { jsonFileTarget } from './json-file-driver.ts'

export const factoryDriver: McpDriver = {
  host: 'factory',
  target(context) {
    const user = context.scope === 'user'
    const base = user ? context.home : context.root
    const fallback = join(base, '.factory', 'mcp.json')

    const file = selectConfigFile({
      base,
      user,
      fallback,
      candidates: [fallback],
      host: 'Factory Droid',
    })

    if (typeof file !== 'string') return file

    // Droid writes only user config and drops other top-level fields on a rewrite.
    return {
      ...jsonFileTarget({
        base,
        user,
        file,
        format: 'strict-json',
        expectedEntry({ command, args = [], env = [] }) {
          return {
            type: 'stdio',
            command,
            args,
            ...(env.length > 0 && { env: Object.fromEntries(references(env)) }),
          }
        },
      }),
      normalizeEntry({ type, args, env, disabled, ...entry }) {
        const emptyEnv = record(env) && Object.keys(env).length === 0

        return {
          ...entry,
          type: type ?? 'stdio',
          args: args ?? [],
          ...(env !== undefined && !emptyEnv && { env }),
          ...(disabled !== undefined && disabled !== false && { disabled }),
        }
      },
    }
  },
}
