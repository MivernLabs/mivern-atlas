import { type McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { portablePath } from '../files/index.ts'
import { AtlasError } from '../errors/index.ts'
import { listRules, type GuidanceRules } from '../project/index.ts'
import { checkProjectPath, type ToolLocations } from './locations.ts'
import { pathInput, readOnly, scopeSchema, toolResult } from './tool-result.ts'

const fileSize = { path: z.string(), bytes: z.number() }
const itemSize = { name: z.string(), bytes: z.number() }

const outputSchema = z.looseObject({
  schema: z.literal(1),
  file: z.looseObject({
    ...fileSize,
    path: z.string().nullable(),
    managedBytes: z.number(),
    overheadBytes: z.number(),
  }),
  budgets: z.array(
    z.looseObject({
      host: z.enum(['codex', 'antigravity']),
      limit: z.number(),
      bytes: z.number(),
      files: z.array(z.looseObject(fileSize)),
    }),
  ),
  items: z.array(
    z.discriminatedUnion('kind', [
      z.looseObject({
        ...itemSize,
        kind: z.literal('rule'),
        version: z.null(),
      }),
      z.looseObject({
        ...itemSize,
        kind: z.literal('pack'),
        version: z.string(),
        overheadBytes: z.number(),
        sections: z.array(
          z.looseObject({
            heading: z.string(),
            occurrence: z.number().optional(),
            bytes: z.number(),
            enabled: z.boolean(),
          }),
        ),
      }),
    ]),
  ),
}) satisfies z.ZodType<GuidanceRules>

export function registerRules(
  server: McpServer,
  locations: ToolLocations,
  signal: AbortSignal,
): void {
  server.registerTool(
    'rules',
    {
      description: 'Show rendered rules, packs and guidance budgets.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        scope: scopeSchema.optional(),
        path: pathInput
          .describe('Configured scope path relative to the project root.')
          .optional(),
      }),
      outputSchema,
    },
    ({ scope = 'project', path }, request) =>
      toolResult(AbortSignal.any([signal, request.mcpReq.signal]), async () => {
        const context = locations.context(scope)
        const folder = path === undefined ? undefined : portablePath(path)

        if (scope === 'user' && folder !== undefined)
          throw new AtlasError(
            'mcp-path',
            'A rules path requires project scope.',
          )

        if (scope === 'project' && folder !== undefined)
          checkProjectPath(context.root, folder)

        const output = await listRules(context, folder)

        return output satisfies z.input<typeof outputSchema>
      }),
  )
}
