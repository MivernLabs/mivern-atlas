import { type McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  doctorJson,
  doctorProject,
  type DiagnosticJson,
} from '../project/index.ts'
import { type ToolLocations } from './locations.ts'
import { readOnly, scopeSchema, toolResult } from './tool-result.ts'

const outputSchema = z.looseObject({
  schema: z.literal(1),
  diagnostics: z.array(
    z.looseObject({
      ok: z.boolean(),
      file: z.string(),
      message: z.string(),
      level: z.enum(['ok', 'info', 'warn', 'fail']),
      action: z.string().optional(),
      why: z.string().optional(),
      next: z.array(z.string()).optional(),
    }),
  ),
}) satisfies z.ZodType<{ schema: 1; diagnostics: DiagnosticJson[] }>

export function registerDoctor(
  server: McpServer,
  locations: ToolLocations,
  signal: AbortSignal,
): void {
  server.registerTool(
    'doctor',
    {
      description: 'Check pins, guidance, skills and MCP servers.',
      annotations: readOnly,
      inputSchema: z.strictObject({ scope: scopeSchema.optional() }),
      outputSchema,
    },
    ({ scope = 'project' }, request) =>
      toolResult(AbortSignal.any([signal, request.mcpReq.signal]), async () => {
        const diagnostics = await doctorProject({
          ...locations.context(scope),
          homeOverride: locations.home,
        })

        return {
          schema: 1,
          diagnostics: doctorJson(diagnostics),
        } satisfies z.input<typeof outputSchema>
      }),
  )
}
