import { errorMessage, isProgrammingError } from '../../errors/index.ts'
import { type SectionInsertion } from '../../guidance/index.ts'
import { readStateText } from '../../files/index.ts'

type ScopeReceipt = {
  identity: string
  created: boolean
  insertion?: SectionInsertion
}

export type ScopeReceipts = Record<string, ScopeReceipt>

export class ScopeReceiptsError extends Error {
  constructor(
    readonly file: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'ScopeReceiptsError'
  }
}

export function readScopeReceipts(
  path: string | undefined,
  label: string,
): ScopeReceipts {
  if (path === undefined) return Object.create(null)

  const invalid = (cause?: unknown) =>
    new ScopeReceiptsError(
      label,
      `Invalid scope ownership records in ${label}.`,
      { cause },
    )

  let raw: string | undefined

  try {
    raw = readStateText(path, invalid, label)
  } catch (cause) {
    if (cause instanceof ScopeReceiptsError || isProgrammingError(cause)) {
      throw cause
    }

    throw new ScopeReceiptsError(label, errorMessage(cause), { cause })
  }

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
      throw new ScopeReceiptsError(
        label,
        `Invalid scope ownership record in ${label}.`,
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
      throw new ScopeReceiptsError(
        label,
        `Invalid scope insertion record in ${label}.`,
      )
    }
  }

  return Object.assign(Object.create(null), parsed)
}
