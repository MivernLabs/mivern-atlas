import { McpServer } from '@modelcontextprotocol/server'
import { version } from '../../package.json'
import { registerDoctor } from './doctor.ts'
import { registerExplain } from './explain.ts'
import { type ToolLocations } from './locations.ts'
import { registerRules } from './rules.ts'

export function createAtlasServer(locations: ToolLocations): McpServer {
  const server = new McpServer({ name: 'atlas', version })

  registerExplain(server, locations)
  registerRules(server, locations)
  registerDoctor(server, locations)

  return server
}
