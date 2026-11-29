import { renderLine, type OutputPart } from '../output/index.ts'

export type ErrorDetails = {
  readonly diagnosticMessage?: string
  readonly why?: string | undefined
  readonly next?: readonly (string | readonly OutputPart[])[]
  readonly suggestions?: readonly string[]
}

export class AtlasError extends Error {
  readonly diagnosticMessage: string
  readonly why: string | undefined
  readonly next: NonNullable<ErrorDetails['next']>
  readonly suggestions: readonly string[]

  constructor(
    readonly code: string,
    readonly what: string,
    details: ErrorDetails = {},
  ) {
    const { why, next = [], suggestions = [] } = details

    super(
      [
        what,
        why,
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
    this.next = [...next]
    this.suggestions = [...suggestions]
  }
}
