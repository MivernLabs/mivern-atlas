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

// Give the host the same ten-minute window on both protocol revisions.
export const proposalApprovalSeconds = 600

export type ProposalRound = {
  readonly id: string
  readonly scope: Scope
  readonly allowApproval: boolean
}

const responseKey = 'approve'
const maxPromptDiffLength = 8_000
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
      readonly message: string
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

        // Turn a relative --home into the absolute path for printed commands.
        const context =
          located.scope === 'user' && located.homeOverride !== undefined
            ? { ...located, homeOverride: located.root }
            : located

        const folder = path === undefined ? null : portablePath(path)

        // Authored rule files end with a line ending, like every file Atlas writes.
        const content = input.content.endsWith('\n')
          ? input.content
          : input.content + '\n'

        const draft = { ...input, content, path: folder }
        const round = request.mcpReq.requestState<ProposalRound>()

        if (round !== undefined) {
          const staged = resumeProposal(context, round, draft)

          if (!round.allowApproval) return pending(context, staged)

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

        const allowApproval = staged.view.diff.length <= maxPromptDiffLength
        const params = approvalPrompt(context, staged, allowApproval)

        if (modern) {
          const requestState = await rounds.mint(
            { id: staged.record.id, scope, allowApproval },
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
            { signal: requestSignal, timeout: proposalApprovalSeconds * 1_000 },
          )
          .catch(() => undefined)

        if (!allowApproval) return pending(context, staged)

        return finishProposal(context, staged, answer, requestSignal)
      })
    },
  )
}

function approvalPrompt(
  context: ProjectContext,
  { view }: StagedProposal,
  allowApproval: boolean,
): ElicitRequestFormParams {
  const file = visiblePath(view.file)

  const heading = allowApproval
    ? `Approve the rule proposal for ${file}?`
    : `Review the rule proposal for ${file} in the CLI.`

  const diff = allowApproval
    ? view.diff
    : truncatedDiff(context, view.id, view.diff)

  return {
    mode: 'form',
    message: `${heading}\n\nReason\n${visiblePath(view.reason)}\n\n${diff}`,
    requestedSchema: allowApproval
      ? {
          type: 'object',
          properties: { approve: { type: 'boolean', title: 'Approve rule' } },
          required: ['approve'],
        }
      : { type: 'object', properties: {} },
  }
}

function truncatedDiff(
  context: ProjectContext,
  id: string,
  diff: string,
): string {
  const lines = diff.split('\n')
  const visible: string[] = []
  let length = 0

  for (const line of lines) {
    const next = length + line.length + Number(visible.length > 0)

    if (next > maxPromptDiffLength) break

    visible.push(line)
    length = next
  }

  const omitted = lines.length - visible.length

  const preview = previewCommand(context, id)

  return `${visible.join('\n')}\n\nAtlas omitted ${omitted} diff ${omitted === 1 ? 'line' : 'lines'}. Run ${preview} for the full diff.`
}

function previewCommand(context: ProjectContext, id: string): string {
  return scopedCommand(
    `atlas rules approve ${id} --dry-run`,
    scopeFlags(context),
  )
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

  if (result.data.action === 'decline')
    return pending(context, staged, 'The host declined the form.')

  const { id } = staged.view

  if (!result.data.content.approve) {
    await declineProposal(context, id)

    return {
      schema: 1,
      status: 'declined',
      id,
      file: staged.view.file,
      diff: staged.view.diff,
    }
  }

  const { file, diff } = await approveProposal(context, id)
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
  note?: string,
): ProposalOutput {
  const { id, file, diff } = view
  const approve = proposalCommand(context, 'approve', id)
  const preview = previewCommand(context, id)
  const instruction = `Ask the owner to review the proposal with ${preview} and run ${approve} if they approve it.`

  return {
    schema: 1,
    status: 'pending',
    id,
    file,
    diff,
    next: {
      approve,
      decline: proposalCommand(context, 'decline', id),
    },
    message: note ? `${note} ${instruction}` : instruction,
  }
}
