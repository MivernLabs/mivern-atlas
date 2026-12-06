import { type McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { explain } from '../explain/index.ts'
import { allHosts, isHostId } from '../hosts/index.ts'
import { type ToolLocations } from './locations.ts'
import { pathInput, readOnly, scopeSchema, toolResult } from './tool-result.ts'

const hostId = z.enum(allHosts)
const strings = z.array(z.string())

const source = z.discriminatedUnion('kind', [
  z.looseObject({ kind: z.literal('bundled') }),
  z.looseObject({
    kind: z.literal('local'),
    alias: z.string(),
    path: z.string(),
  }),
  z.looseObject({
    kind: z.literal('github'),
    alias: z.string(),
    repository: z.string(),
    path: z.string(),
    commit: z.string(),
  }),
])

const group = z.looseObject({
  folder: z.string().nullable(),
  rules: strings,
  packs: z.array(
    z.looseObject({
      name: z.string(),
      version: z.string(),
      source,
      sections: z.array(
        z.looseObject({
          heading: z.string(),
          occurrence: z.number().optional(),
          enabled: z.boolean(),
        }),
      ),
    }),
  ),
})

const host = z.looseObject({
  id: hostId,
  files: z.array(
    z.looseObject({
      path: z.string(),
      bytes: z.number(),
      group: z.number().nullable(),
      discovery: z.enum(['automatic', 'configuration', 'manual']),
    }),
  ),
  budgets: z.array(
    z.looseObject({
      limit: z.number(),
      bytes: z.number(),
      over: z.boolean(),
      files: strings,
    }),
  ),
  skills: z.array(
    z.looseObject({
      name: z.string(),
      path: z.string(),
      source: z.string(),
      revision: z.string().nullable(),
    }),
  ),
  diagnostics: z.array(
    z.looseObject({ path: z.string(), message: z.string() }),
  ),
})

export function registerExplain(
  server: McpServer,
  locations: ToolLocations,
): void {
  server.registerTool(
    'explain',
    {
      description: 'Show which guidance and skills apply at a path.',
      annotations: readOnly,
      inputSchema: z.strictObject({
        scope: scopeSchema.optional(),
        path: pathInput
          .describe(
            'File or directory inside the project. Relative paths start at the launch directory.',
          )
          .optional(),
        hosts: z.array(z.union([hostId, z.literal('all')])).optional(),
      }),
      outputSchema: z.looseObject({
        schema: z.literal(1),
        scope: scopeSchema,
        root: z.string(),
        path: z.string(),
        folder: z.string().nullable(),
        groups: z.array(group),
        hosts: z.array(host),
      }),
    },
    ({ scope = 'project', path, hosts }) =>
      toolResult(async () => {
        const { cwd, home } = locations

        const root =
          scope === 'project' || path !== undefined
            ? locations.context('project').root
            : undefined

        return explain({
          cwd,
          home,
          scope,
          projectRoot: root,
          path,
          hosts: hosts?.includes('all') ? 'all' : hosts?.filter(isHostId),
        })
      }),
  )
}
