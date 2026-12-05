import { renderLine, type OutputPart } from '../output/index.ts'

export type ErrorDetails = {
  readonly diagnosticMessage?: string
  readonly why?: string | undefined
  readonly details?: readonly string[]
  readonly next?: readonly (string | readonly OutputPart[])[]
  readonly suggestions?: readonly string[]
}

export class AtlasError extends Error {
  readonly diagnosticMessage: string
  readonly why: string | undefined
  readonly details: readonly string[]
  readonly next: NonNullable<ErrorDetails['next']>
  readonly suggestions: readonly string[]

  constructor(
    readonly code: string,
    readonly what: string,
    details: ErrorDetails = {},
  ) {
    const { why, details: reasons = [], next = [], suggestions = [] } = details

    super(
      [
        what,
        why,
        ...reasons,
        suggestions.length
          ? `Did you mean ${suggestions.join(', ')}?`
          : undefined,
        ...next.map((line) => renderLine(line)),
      ]
        .filter(Boolean)
        .join(' '),
    )

    this.name = 'AtlasError'
    this.diagnosticMessage = details.diagnosticMessage ?? this.message
    this.why = why
    this.details = [...reasons]
    this.next = [...next]
    this.suggestions = [...suggestions]
  }
}
