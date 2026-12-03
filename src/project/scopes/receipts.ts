import { type SectionInsertion } from '../../guidance/index.ts'
import { portablePath, readStateText } from '../../files/index.ts'

type ScopeReceipt = {
  identity: string
  created: boolean
  insertion?: SectionInsertion
}

export type ScopeReceipts = Record<string, ScopeReceipt>

export function readScopeReceipts(path?: string): ScopeReceipts {
  if (path === undefined) return Object.create(null)

  const invalid = (cause?: unknown) =>
    new Error(`Invalid scope ownership records in ${portablePath(path)}.`, {
      cause,
    })

  const raw = readStateText(path, invalid)
  let parsed: unknown

  try {
    parsed = raw === undefined ? {} : JSON.parse(raw)
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause

    throw invalid(cause)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw invalid()

  for (const receipt of Object.values(parsed) as ScopeReceipt[]) {
    if (
      !receipt ||
      !/^[a-f0-9]{64}$/.test(receipt.identity) ||
      typeof receipt.created !== 'boolean'
    ) {
      throw new Error(
        `Invalid scope ownership record in ${portablePath(path)}.`,
      )
    }

    const { insertion } = receipt

    if (
      insertion !== undefined &&
      (!insertion ||
        !/^[a-f0-9]{64}$/.test(insertion.prefix) ||
        !/^(?:\r?\n){0,2}$/.test(insertion.gap) ||
        !/^(?:\r?\n)$/.test(insertion.newline))
    ) {
      throw new Error(
        `Invalid scope insertion record in ${portablePath(path)}.`,
      )
    }
  }

  return Object.assign(Object.create(null), parsed)
}
