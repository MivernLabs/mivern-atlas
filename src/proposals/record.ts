import { z } from 'zod'
import { guidanceLimits } from '../hosts/guidance-limits.ts'

export const proposalId = z.uuidv4()

export const proposalFields = {
  file: z
    .string()
    .max(100)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/),
  content: z
    .string()
    .max(guidanceLimits.codex)
    .regex(/^[^\u0000]*$/u),
  reason: z.string().min(1).max(500),
}

export const proposalRecord = z.strictObject({
  schema: z.literal(1),
  id: proposalId,
  scope: z.enum(['project', 'user']),
  path: z.string().nullable(),
  ...proposalFields,
  base: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  created: z.iso.datetime(),
})

export type ProposalRecord = Readonly<z.infer<typeof proposalRecord>>
export type ProposalDraft = Readonly<
  Pick<ProposalRecord, 'path' | 'file' | 'content' | 'reason'>
>
