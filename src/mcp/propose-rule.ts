import {
  CLIENT_CAPABILITIES_META_KEY,
  type ClientCapabilities,
  inputRequired,
  type ElicitRequestFormParams,
  type McpServer,
  type RequestStateCodec,
} from '@modelcontextprotocol/server'
import { z } from 'zod'
import { AtlasError } from '../errors/index.ts'
import { portablePath } from '../files/index.ts'
import { visiblePath } from '../guidance/index.ts'
import { type Scope } from '../hosts/index.ts'
import { scopedCommand } from '../output/index.ts'
import { type ProjectContext, scopeFlags } from '../project/index.ts'
import {
  approveProposal,
  declineProposal,
  getProposal,
  proposalCommand,
  proposalFields,
  stageProposal,
  type ProposalDraft,
  type StagedProposal,
} from '../proposals/index.ts'
import { checkProjectPath, type ToolLocations } from './locations.ts'
import { pathInput, scopeSchema, toolResult } from './tool-result.ts'

export type ProposalRound = { readonly id: string; readonly scope: Scope }

const responseKey = 'approve'
const approvalContent = z.strictObject({ approve: z.boolean() })

const elicitResponse = z.discriminatedUnion('action', [
  z.object({ action: z.literal('accept'), content: approvalContent }),
  z.object({ action: z.literal('decline') }),
  z.object({ action: z.literal('cancel') }),
])

const outputSchema = z.looseObject({
  schema: z.literal(1),
  status: z.enum(['approved', 'declined', 'pending']),
  id: z.string(),
  file: z.string(),
  diff: z.string(),
  next: z.object({ approve: z.string(), decline: z.string() }).optional(),
  message: z.string().optional(),
})

type ProposalOutput = {
  readonly schema: 1
  readonly id: string
  readonly file: string
  readonly diff: string
} & (
  | {
      readonly status: 'pending'
      readonly next: { approve: string; decline: string }
    }
  | { readonly status: 'approved'; readonly message: string }
  | { readonly status: 'declined' }
)

export function registerProposeRule(
  server: McpServer,
  locations: ToolLocations,
  signal: AbortSignal,
  rounds: RequestStateCodec<ProposalRound>,
): void {
  server.registerTool(
    'propose_rule',
    {
      description: 'Stage a new or revised authored rule for owner approval.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        scope: scopeSchema.default('project'),
        path: pathInput
          .describe('Configured scope path relative to the project root.')
          .optional(),
        ...proposalFields,
      }),
      outputSchema,
    },
    ({ scope, path, ...input }, request) => {
      const requestSignal = AbortSignal.any([signal, request.mcpReq.signal])

      return toolResult(requestSignal, async () => {
        const located = locations.context(scope)

        const context =
          located.homeOverride === undefined
            ? located
            : { ...located, homeOverride: located.root }

        const folder = path === undefined ? null : portablePath(path)
        const draft = { ...input, path: folder }
        const round = request.mcpReq.requestState<ProposalRound>()

        if (round !== undefined) {
          const staged = resumeProposal(context, round, draft)

          return finishProposal(
            context,
            staged,
            request.mcpReq.inputResponses?.[responseKey],
            requestSignal,
          )
        }

        if (folder !== null) {
          if (scope === 'user')
            throw new AtlasError(
              'mcp-path',
              'A rule proposal path requires project scope.',
            )

          checkProjectPath(context.root, folder)
        }

        requestSignal.throwIfAborted()
        const staged = await stageProposal(context, draft)
        const envelope = request.mcpReq.envelope

        const modern =
          envelope !== undefined && CLIENT_CAPABILITIES_META_KEY in envelope

        // The SDK validates this required modern key before calling the tool.
        // Its 2.4.0 declaration omits the keys of RequestMetaEnvelope.
        const capabilities = modern
          ? (envelope[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities)
          : server.server.getClientCapabilities()

        const elicitation = capabilities?.elicitation

        const form =
          elicitation !== undefined &&
          (elicitation.form !== undefined || elicitation.url === undefined)

        if (!form || requestSignal.aborted) return pending(context, staged)

        const params = approvalPrompt(staged)

        if (modern) {
          const requestState = await rounds.mint(
            { id: staged.record.id, scope },
            request,
          )

          return inputRequired({
            requestState,
            inputRequests: { [responseKey]: inputRequired.elicit(params) },
          })
        }

        const answer = await request.mcpReq
          .send(
            { method: 'elicitation/create', params },
            { signal: requestSignal },
          )
          .catch(() => undefined)

        return finishProposal(context, staged, answer, requestSignal)
      })
    },
  )
}

function approvalPrompt({ view }: StagedProposal): ElicitRequestFormParams {
  return {
    mode: 'form',
    message: `Approve the rule proposal for ${visiblePath(view.file)}?\n\nReason\n${visiblePath(view.reason)}\n\n${view.diff}`,
    requestedSchema: {
      type: 'object',
      properties: { approve: { type: 'boolean', title: 'Approve rule' } },
      required: ['approve'],
    },
  }
}

function resumeProposal(
  context: ProjectContext,
  { id, scope }: ProposalRound,
  draft: ProposalDraft,
): StagedProposal {
  if (context.scope === scope) {
    const staged = getProposal(context, id)
    const { path, file, content } = staged.record

    if (path === draft.path && file === draft.file && content === draft.content)
      return staged
  }

  throw new AtlasError(
    'proposal-record',
    'The approval response does not match the staged rule.',
  )
}

async function finishProposal(
  context: ProjectContext,
  staged: StagedProposal,
  answer: unknown,
  signal: AbortSignal,
): Promise<ProposalOutput> {
  const result = elicitResponse.safeParse(answer)

  if (signal.aborted || !result.success || result.data.action === 'cancel')
    return pending(context, staged)

  const { id, file, diff } = staged.view

  if (result.data.action === 'decline' || !result.data.content.approve) {
    await declineProposal(context, id)

    return { schema: 1, status: 'declined', id, file, diff }
  }

  await approveProposal(context, id)
  const sync = scopedCommand('atlas sync', scopeFlags(context))

  return {
    schema: 1,
    status: 'approved',
    id,
    file,
    diff,
    message: `Run ${sync} to render the rule.`,
  }
}

function pending(
  context: ProjectContext,
  { view }: StagedProposal,
): ProposalOutput {
  const { id, file, diff } = view

  return {
    schema: 1,
    status: 'pending',
    id,
    file,
    diff,
    next: {
      approve: proposalCommand(context, 'approve', id),
      decline: proposalCommand(context, 'decline', id),
    },
  }
}
