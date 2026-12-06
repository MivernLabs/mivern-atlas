import { McpServer } from '@modelcontextprotocol/server'
import { version } from '../../package.json'
import { registerDoctor } from './doctor.ts'
import { registerExplain } from './explain.ts'
import { type ToolLocations } from './locations.ts'
import { registerRules } from './rules.ts'

export function createAtlasServer(
  locations: ToolLocations,
  signal: AbortSignal,
): McpServer {
  const server = new McpServer({ name: 'atlas', version })

  registerExplain(server, locations, signal)
  registerRules(server, locations, signal)
  registerDoctor(server, locations, signal)

  return server
}
