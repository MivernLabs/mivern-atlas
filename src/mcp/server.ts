import { randomBytes } from 'node:crypto'
import {
  createRequestStateCodec,
  McpServer,
} from '@modelcontextprotocol/server'
import { version } from '../../package.json'
import { registerDoctor } from './doctor.ts'
import { registerExplain } from './explain.ts'
import { type ToolLocations } from './locations.ts'
import { registerRules } from './rules.ts'
import {
  proposalApprovalSeconds,
  registerProposeRule,
  type ProposalRound,
} from './propose-rule.ts'

export function createAtlasServer(
  locations: ToolLocations,
  signal: AbortSignal,
): McpServer {
  const rounds = createRequestStateCodec<ProposalRound>({
    key: randomBytes(32),
    ttlSeconds: proposalApprovalSeconds,
    bind: ({ mcpReq }) => mcpReq.method,
  })

  const server = new McpServer(
    { name: 'atlas', version },
    { requestState: { verify: rounds.verify } },
  )

  registerExplain(server, locations, signal)
  registerRules(server, locations, signal)
  registerDoctor(server, locations, signal)
  registerProposeRule(server, locations, signal, rounds)

  return server
}
