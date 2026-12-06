import { type McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { AtlasError, errorMessage } from '../errors/index.ts'
import { portablePath } from '../files/index.ts'
import { validateScopePath } from '../manifest/index.ts'
import { listRules } from '../project/index.ts'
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
})

export function registerRules(
  server: McpServer,
  locations: ToolLocations,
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
    ({ scope = 'project', path }) =>
      toolResult(async () => {
        const context = locations.context(scope)

        if (path === undefined) return listRules(context)

        if (scope === 'user')
          throw new AtlasError(
            'mcp-path',
            'A rules path requires project scope.',
          )

        const folder = portablePath(path)

        try {
          validateScopePath(folder)
        } catch (error) {
          throw new AtlasError('mcp-path', errorMessage(error))
        }

        checkProjectPath(context.root, folder)

        return listRules(context, folder)
      }),
  )
}
