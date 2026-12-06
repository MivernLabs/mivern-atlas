import { type McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { doctorJson, doctorProject } from '../project/index.ts'
import { type ToolLocations } from './locations.ts'
import { readOnly, scopeSchema, toolResult } from './tool-result.ts'

export function registerDoctor(
  server: McpServer,
  locations: ToolLocations,
): void {
  server.registerTool(
    'doctor',
    {
      description: 'Check pins, managed guidance, size budgets and skills.',
      annotations: readOnly,
      inputSchema: z.strictObject({ scope: scopeSchema.optional() }),
      outputSchema: z.looseObject({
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
      }),
    },
    ({ scope = 'project' }) =>
      toolResult(async () => {
        const diagnostics = await doctorProject(locations.context(scope))

        return { schema: 1 as const, diagnostics: doctorJson(diagnostics) }
      }),
  )
}
