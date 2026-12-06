import { Client, type CallToolResult } from '@modelcontextprotocol/client'
import { z } from 'zod'
import {
  InMemoryTransport,
  type ClientCapabilities,
  type ElicitRequestParams,
  type ElicitResult,
} from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { createAtlasServer } from '../../src/mcp/server.ts'
import { toolLocations } from '../../src/mcp/locations.ts'

export function proposalClient(options: {
  cwd: string
  home: string
  version: '2025-11-25' | '2026-07-28'
  capabilities?: ClientCapabilities
  answer?: (params: ElicitRequestParams) => ElicitResult | Promise<ElicitResult>
  signal?: AbortSignal
}): {
  client: Client
  connect: () => Promise<void>
  close: () => Promise<void>
} {
  const { cwd, home, version, capabilities, answer, signal } = options

  const locations = toolLocations(cwd, home)
  const serverSignal = signal ?? new AbortController().signal

  const client = new Client(
    { name: 'atlas-proposals-test', version: '1.0.0' },
    {
      versionNegotiation: {
        mode: version === '2025-11-25' ? 'legacy' : { pin: version },
      },
      ...(capabilities === undefined ? {} : { capabilities }),
    },
  )

  const [serverTransport, clientTransport] =
    InMemoryTransport.createLinkedPair()

  if (answer)
    client.setRequestHandler('elicitation/create', ({ params }) =>
      answer(params),
    )

  const server = serveStdio(() => createAtlasServer(locations, serverSignal), {
    transport: serverTransport,
  })

  return {
    client,
    connect: () => client.connect(clientTransport),
    async close() {
      try {
        await client.close()
      } finally {
        await server.close()
      }
    },
  }
}

const proposalContentSchema = z.looseObject({
  id: z.string(),
  diff: z.string(),
  next: z
    .looseObject({
      approve: z.string(),
      decline: z.string(),
    })
    .optional(),
})

export function proposalContent(
  result: CallToolResult,
): z.infer<typeof proposalContentSchema> {
  return proposalContentSchema.parse(result.structuredContent)
}
